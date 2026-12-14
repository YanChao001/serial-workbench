use super::*;
use crate::capture::writer::{CaptureLimits, CaptureWriter};
use base64::Engine as _;
use serde_json::{Value, json};

fn source(session: &str, epoch: u64) -> CaptureSource {
    serde_json::from_value(json!({
        "hostId":"h","instanceEpoch":"1","sessionId":session,"sessionEpoch":epoch.to_string(),
        "configurationDigest":"0000000000000000000000000000000000000000000000000000000000000000",
        "configuration":SerialConfiguration::default(),"timePrecision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}
    })).unwrap()
}
fn event(
    session: &str,
    epoch: u64,
    seq: u64,
    direction: &str,
    start: usize,
    bytes: &[u8],
) -> CaptureEntry {
    let mut payload = json!({"bytesBase64":base64::engine::general_purpose::STANDARD.encode(bytes),"byteStart":start.to_string(),"byteEnd":(start+bytes.len()).to_string()});
    if direction == "tx_intent" {
        payload["operationId"] = "tx-owner".into();
    }
    CaptureEntry::Event(Box::new(serde_json::from_value(json!({
        "hostId":"h","instanceEpoch":"1","sessionId":session,"sessionEpoch":epoch.to_string(),"eventSeq":seq.to_string(),"configurationRevision":"1",
        "time":{"clockId":"c","sourceMonoNs":seq.to_string(),"receivedWallTime":"2026-11-07T00:00:00Z","precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},
        "kind":direction,"payload":payload
    })).unwrap()))
}
fn export(sources: Vec<CaptureSource>, entries: Vec<CaptureEntry>) -> Vec<Value> {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let mut writer =
        CaptureWriter::create(&root.join("source"), sources, CaptureLimits::default()).unwrap();
    for entry in entries {
        writer.push(entry, 0).unwrap();
    }
    writer.finish().unwrap();
    export_jsonl(&root.join("source"), &root.join("text.jsonl"))
}

fn export_jsonl(capture: &Path, jsonl: &Path) -> Vec<Value> {
    export_text(capture, jsonl).unwrap();
    std::fs::read_to_string(jsonl)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}
fn text(rows: &[Value]) -> String {
    rows.iter().filter_map(|row| row["text"].as_str()).collect()
}

#[test]
fn structured_export_retains_each_clock_of_a_cross_record_character_and_source_boundaries() {
    let mut first = event("sampling", 1, 1, "rx", 0, b"\xe4");
    let mut second = event("sampling", 1, 2, "rx", 1, b"\xb8\xad");
    let mut device_time = event("device", 4, 9, "tx_intent", 0, b"probe\n");
    for (entry, time_source, name, time_value) in [
        (
            &mut first,
            TimeSource::HostRead,
            "host-clock",
            9_007_199_254_740_993,
        ),
        (&mut second, TimeSource::SampleClock, "sampler", 600),
        (&mut device_time, TimeSource::Device, "controller-clock", 42),
    ] {
        let CaptureEntry::Event(event) = entry else {
            unreachable!()
        };
        event.time.clock_id = Id::try_from(name).unwrap();
        event.time.source_mono_ns = U64::from(time_value);
        event.time.precision.source = time_source;
    }
    let mut gap = event("sampling", 1, 3, "rx", 3, b"");
    let CaptureEntry::Event(gap_event) = &mut gap else {
        unreachable!()
    };
    gap_event.payload = RawPayload::Gap(SourceGap {
        reason: SourceGapReason::NetworkLoss,
        known_extent: true,
        missing_event_range: None,
        missing_byte_range: Some(DirectionalRange {
            direction: Direction::Rx,
            start: 3.into(),
            end: 7.into(),
        }),
        direction: Some(Direction::Rx),
    });
    gap_event.configuration_revision = 2.into();
    let mut disconnect = event("sampling", 1, 4, "rx", 7, b"");
    let CaptureEntry::Event(disconnect_event) = &mut disconnect else {
        unreachable!()
    };
    disconnect_event.payload =
        RawPayload::Lifecycle(serde_json::from_value(json!({"state": "disconnected"})).unwrap());
    disconnect_event.configuration_revision = 2.into();
    let sources = vec![
        CaptureSource {
            device_id: Some(Id::try_from("sampling-device").unwrap()),
            ..source("sampling", 1)
        },
        CaptureSource {
            device_id: Some(Id::try_from("remote-device").unwrap()),
            ..source("device", 4)
        },
    ];
    let rows = export(sources, vec![first, device_time, second, gap, disconnect]);
    let joined = rows.iter().find(|row| row["text"] == "中").unwrap();
    assert_eq!(joined["deviceId"], "sampling-device");
    assert_eq!(joined["eventSeq"], "2");
    assert_eq!(joined["configurationRevision"], "1");
    assert_eq!(joined["eventTime"]["clockId"], "sampler");
    assert!(joined["recorderMonoNs"].is_string());
    let spans = joined["sourceSpans"].as_array().unwrap();
    assert_eq!(spans.len(), 2);
    assert_eq!(spans[0]["eventSeq"], "1");
    assert_eq!(spans[0]["eventTime"]["precision"]["source"], "host_read");
    assert_eq!(spans[0]["eventTime"]["sourceMonoNs"], "9007199254740993");
    assert_eq!(spans[1]["eventSeq"], "2");
    assert_eq!(spans[1]["eventTime"]["precision"]["source"], "sample_clock");
    let tx = rows.iter().find(|row| row["text"] == "probe\n").unwrap();
    assert_eq!(tx["deviceId"], "remote-device");
    assert_eq!(tx["direction"], "tx");
    assert_eq!(tx["eventTime"]["precision"]["source"], "device");
    let gap = rows.iter().find(|row| row["eventSeq"] == "3").unwrap();
    assert_eq!(gap["configurationRevision"], "2");
    assert_eq!(gap["byteEnd"], "7");
    assert_eq!(gap["entry"]["value"]["payload"]["reason"], "network_loss");
    let closed = rows.iter().find(|row| row["eventSeq"] == "4").unwrap();
    assert_eq!(closed["entry"]["value"]["payload"]["state"], "disconnected");
}

fn plain_log(entries: Vec<CaptureEntry>, options: PlainTextExportOptions) -> String {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let capture = root.join("source");
    let target = root.join("capture.txt");
    let mut writer =
        CaptureWriter::create(&capture, vec![source("s", 1)], CaptureLimits::default()).unwrap();
    for entry in entries {
        writer.push(entry, 0).unwrap();
    }
    writer.finish().unwrap();
    export_at(
        &capture,
        &PathGuard::new(&target).unwrap(),
        TextExportFormat::Text,
        options,
        |temporary, destination| temporary.rename_to(destination, false),
    )
    .unwrap();
    std::fs::read_to_string(target).unwrap()
}

#[test]
fn structured_export_respects_empty_messages_and_fragment_boundaries() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let capture = root.join("source");
    let mut writer =
        CaptureWriter::create(&capture, vec![source("s", 1)], CaptureLimits::default()).unwrap();
    for entry in [
        message(1, 0, b"\xe4", "first", 0, 1),
        message(2, 1, b"", "zero", 0, 0),
        message(3, 1, b"\xb8\xad", "last", 0, 2),
        message(4, 3, b"\xe4", "split", 0, 3),
        message(5, 4, b"\xb8\xad", "split", 1, 3),
    ] {
        writer.push(entry, 0).unwrap();
    }
    writer.finish().unwrap();
    let jsonl = root.join("text.jsonl");
    let csv = root.join("text.csv");
    export_text(&capture, &jsonl).unwrap();
    export_text_observed(&capture, &csv, TextExportFormat::Csv, |_| {}).unwrap();
    let rows: Vec<Value> = std::fs::read_to_string(jsonl)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(text(&rows), "���中");
    let empty = rows.iter().find(|row| row["eventSeq"] == "2").unwrap();
    assert_eq!(empty["text"], "");
    assert_eq!(empty["byteStart"], "1");
    assert_eq!(empty["byteEnd"], "1");
    assert_eq!(
        rows.last().unwrap()["sourceSpans"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let csv = std::fs::read_to_string(csv).unwrap();
    let mut lines = csv.lines();
    let columns: Vec<_> = lines.next().unwrap().split(',').collect();
    for row in &rows {
        let cells = read_csv_cells(lines.next().unwrap());
        for key in ["eventSeq", "byteStart", "byteEnd"] {
            let index = columns.iter().position(|column| *column == key).unwrap();
            assert_eq!(cells[index], row[key].as_str().unwrap());
        }
        let index = columns
            .iter()
            .position(|column| *column == "textJson")
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&cells[index]).unwrap(),
            row["text"]
        );
    }
    assert!(lines.next().is_none());
}

#[test]
fn plain_log_preserves_empty_messages_at_shared_offsets() {
    let log = plain_log(
        vec![
            message(1, 0, b"\xe4", "first", 0, 1),
            message(2, 1, b"", "zero-a", 0, 0),
            message(3, 1, b"", "zero-b", 0, 0),
            message(4, 1, b"\xb8\xad\n", "last", 0, 3),
        ],
        PlainTextExportOptions::default(),
    );
    let lines: Vec<_> = log.lines().collect();
    assert_eq!(lines.len(), 5, "{log}");
    assert!(lines[1].ends_with(r"records=1..1 bytes=[0, 1) time=received partial | \xE4"));
    for index in [2, 3] {
        assert!(lines[index].contains(&format!(
            "records={index}..{index} bytes=[1, 1) time=received empty-message"
        )));
    }
    assert!(lines[4].ends_with(r"records=4..4 bytes=[1, 4) time=received line | \xB8\xAD"));
}

#[test]
fn plain_log_decodes_only_contiguous_fragments_of_one_message() {
    let log = plain_log(
        vec![
            message(1, 0, b"\xe4", "first", 0, 1),
            message(2, 1, b"\xb8\xad\n", "next", 0, 3),
            message(3, 4, b"\xe4", "split", 0, 4),
            message(4, 5, b"\xb8\xad\n", "split", 1, 4),
        ],
        PlainTextExportOptions::default(),
    );
    let lines: Vec<_> = log.lines().collect();
    assert_eq!(lines.len(), 4, "{log}");
    assert!(lines[1].ends_with(r"partial | \xE4"));
    assert!(lines[2].ends_with(r"line | \xB8\xAD"));
    assert!(lines[3].ends_with("records=3..4 bytes=[4, 8) time=received line | 中"));
}

fn message(
    seq: u64,
    start: usize,
    bytes: &[u8],
    id: &str,
    offset: u64,
    length: u64,
) -> CaptureEntry {
    let mut entry = event("s", 1, seq, "rx", start, bytes);
    let CaptureEntry::Event(event) = &mut entry else {
        unreachable!()
    };
    let RawPayload::Rx(rx) = &mut event.payload else {
        unreachable!()
    };
    rx.message = Some(MessageFragment {
        message_id: Id::try_from(id).unwrap(),
        message_type: "datagram".into(),
        fragment_offset: offset.into(),
        message_length: length.into(),
    });
    entry
}

#[test]
fn plain_log_keeps_grep_tokens_and_utf8_across_records_and_marks_invalid_bytes() {
    let mut first = event("s", 1, 1, "rx", 0, b"REA");
    let CaptureEntry::Event(first_event) = &mut first else {
        unreachable!()
    };
    first_event.time.source_wall_time = Some(Timestamp::try_from("2026-11-06T23:59:59Z").unwrap());
    let log = plain_log(
        vec![
            first,
            event("s", 1, 2, "tx_intent", 0, b"out\n"),
            event("s", 1, 3, "rx", 3, b"DY \xe4"),
            event("s", 1, 4, "rx", 7, b"\xb8\xad\r"),
            event("s", 1, 5, "rx", 10, b"\n"),
            event("s", 1, 6, "rx", 11, b"\xff\\\x1b"),
        ],
        PlainTextExportOptions {
            timestamp: PlainTextTimestamp::Source,
            direction: Some(Direction::Rx),
            ..Default::default()
        },
    );
    let lines: Vec<_> = log.lines().collect();
    assert_eq!(lines.len(), 3, "{log}");
    assert!(lines[0].starts_with("# Serial Workbench text log v1 source="));
    assert!(lines[1].starts_with("2026-11-06T23:59:59Z RX "));
    assert!(lines[1].ends_with("records=1..5 bytes=[0, 11) time=source line | READY 中"));
    assert!(
        lines[2].ends_with(
            r"records=6..6 bytes=[11, 14) time=received-fallback partial | \xFF\\\u{1B}"
        )
    );
    assert!(!log.contains("TX") && !log.contains('\x1b'));
}

#[test]
fn plain_log_splits_long_lines_without_cutting_a_utf8_character() {
    let mut bytes = vec![b'A'; 8191];
    bytes.extend_from_slice("😀B\n".as_bytes());
    let log = plain_log(
        vec![event("s", 1, 1, "tx_intent", 0, &bytes)],
        PlainTextExportOptions::default(),
    );
    let lines: Vec<_> = log.lines().collect();
    assert_eq!(lines.len(), 3);
    let (first, first_body) = lines[1].split_once(" | ").unwrap();
    assert!(first.contains("TX "));
    assert!(first.ends_with("bytes=[0, 8195) time=received continued intent"));
    assert_eq!(first_body, format!("{}😀", "A".repeat(8191)));
    assert!(lines[2].ends_with("bytes=[8195, 8197) time=received line intent | B"));
}

#[test]
fn plain_log_distinguishes_ascii_and_latin1_inputs() {
    for (encoding, body) in [
        (PlainTextEncoding::Ascii, r"\xE9"),
        (PlainTextEncoding::Latin1, "é"),
    ] {
        let log = plain_log(
            vec![event("s", 1, 1, "rx", 0, b"\xe9\n")],
            PlainTextExportOptions {
                encoding,
                ..Default::default()
            },
        );
        assert_eq!(
            log.lines().last().unwrap().split_once(" | ").unwrap().1,
            body
        );
    }
}

#[test]
fn plain_log_keeps_bytes_from_legacy_tx_receipts_without_repeating_intents() {
    let receipt = |seq, offset: u64, content: &[u8], operation| {
        let CaptureEntry::Event(mut event) = event("s", 1, seq, "rx", 0, content) else {
            unreachable!()
        };
        let start = offset.into();
        let end = (offset + content.len() as u64).into();
        event.payload = RawPayload::Tx(Box::new(TxReceipt {
            operation_id: Id::try_from(operation).unwrap(),
            session_id: event.session_id.clone(),
            session_epoch: event.session_epoch,
            outcome: TxOutcome::Accepted,
            bytes_base64: Bytes::try_from(
                base64::engine::general_purpose::STANDARD
                    .encode(content)
                    .as_str(),
            )
            .unwrap(),
            byte_start: start,
            byte_end: end,
            accepted_ranges: vec![ByteRange { start, end }],
            unknown_ranges: vec![],
            peer_acknowledged: False,
            backend_error: None,
        }));
        CaptureEntry::Event(event)
    };
    let log = plain_log(
        vec![
            event("s", 1, 1, "tx_intent", 0, b"OUT\n"),
            receipt(2, 0, b"OUT\n", "tx-owner"),
            receipt(3, 4, b"OLD\n", "old-tx"),
        ],
        PlainTextExportOptions::default(),
    );
    assert_eq!(log.matches(" | OUT").count(), 1);
    assert!(log.contains("bytes=[4, 8) time=received line receipt | OLD"));
    assert!(log.contains("outcome=Accepted operation=old-tx"));
}

#[test]
fn final_fix_utf8_all_multibyte_split_points_preserve_text_and_record_spans() {
    for value in ["¢", "中", "😀"] {
        for split in 1..value.len() {
            let rows = export(
                vec![source("s", 1)],
                vec![
                    event("s", 1, 1, "rx", 0, &value.as_bytes()[..split]),
                    event("s", 1, 2, "rx", split, &value.as_bytes()[split..]),
                ],
            );
            assert_eq!(text(&rows), value, "split {split} in {value}");
            assert!(
                rows.iter()
                    .filter(|r| r.get("text").is_some())
                    .all(|r| r["hadReplacement"] == false)
            );
            let row = rows.iter().find(|r| r["text"] == value).unwrap();
            let spans = row["sourceSpans"]
                .as_array()
                .expect("cross-record text needs exact byte and record provenance");
            assert_eq!(spans.len(), 2);
            assert_eq!(spans[0]["recordOrdinal"], "1");
            assert_eq!(spans[1]["recordOrdinal"], "2");
            assert_eq!(spans[0]["byteStart"], "0");
            assert_eq!(spans[0]["byteEnd"], split.to_string());
            assert_eq!(spans[1]["byteStart"], split.to_string());
            assert_eq!(spans[1]["byteEnd"], value.len().to_string());
            for span in spans {
                assert!(span["volume"].is_string());
                assert!(span["recordOffset"].is_string());
                assert!(span["recordLength"].is_string());
            }
        }
    }
}

#[test]
fn final_fix_utf8_decoder_isolates_source_direction_and_epoch() {
    let rows = export(
        vec![source("s", 1), source("other", 1), source("s", 2)],
        vec![
            event("s", 1, 1, "rx", 0, &[0xe4]),
            event("s", 1, 2, "tx_intent", 0, &[0xc2]),
            event("other", 1, 1, "rx", 0, &[0xf0, 0x9f]),
            event("s", 2, 1, "rx", 0, &[0xe6]),
            event("s", 1, 3, "rx", 1, &[0xb8, 0xad]),
            event("s", 1, 4, "tx_intent", 1, &[0xa2]),
            event("other", 1, 2, "rx", 2, &[0x98, 0x80]),
            event("s", 2, 2, "rx", 1, &[0x96, 0x87]),
        ],
    );
    for (session, epoch, direction, want) in [
        ("s", "1", "rx", "中"),
        ("s", "1", "tx", "¢"),
        ("other", "1", "rx", "😀"),
        ("s", "2", "rx", "文"),
    ] {
        let selected: Vec<_> = rows
            .iter()
            .filter(|r| {
                r["sessionId"] == session
                    && r["sessionEpoch"] == epoch
                    && r["direction"] == direction
            })
            .cloned()
            .collect();
        assert_eq!(text(&selected), want);
        assert!(selected.iter().all(|r| r["hadReplacement"] == false));
    }
}

#[test]
fn final_fix_utf8_gap_and_stream_end_flush_only_real_truncated_tails() {
    let gap = CaptureEntry::ReaderGap(Box::new(ReaderGap {
        host_id: Id::try_from("h").unwrap(),
        instance_epoch: 1.into(),
        session_id: Id::try_from("s").unwrap(),
        session_epoch: 1.into(),
        reason: ReaderGapReason::ReaderOverflow,
        missing_event_range: ByteRange {
            start: 2.into(),
            end: 3.into(),
        },
        missing_byte_ranges: None,
    }));
    let rows = export(
        vec![source("s", 1)],
        vec![
            event("s", 1, 1, "rx", 0, &[0xe4, 0xb8]),
            gap,
            event("s", 1, 3, "rx", 3, &[0xad]),
            event("s", 1, 4, "rx", 4, &[0xf0, 0x9f]),
        ],
    );
    assert_eq!(text(&rows), "���");
    assert!(
        rows.iter()
            .filter(|r| r["text"].as_str().is_some_and(|s| !s.is_empty()))
            .all(|r| r["hadReplacement"] == true)
    );
    let tail = rows
        .iter()
        .find(|r| {
            r["text"] == "�"
                && r["sourceSpans"]
                    .as_array()
                    .is_some_and(|spans| spans.iter().any(|s| s["recordOrdinal"] == "4"))
        })
        .expect("truncated EOF must preserve its source record");
    assert_eq!(tail["sourceSpans"][0]["byteStart"], "4");
    assert_eq!(tail["sourceSpans"][0]["byteEnd"], "6");
}

#[test]
fn replay_and_exports_keep_each_hosts_clock_when_a_character_spans_records() {
    use crate::capture::replay::ReplayReader;

    // 两台 Host 共用相同会话号和代次。第二台的“中”被第一台的 A 隔开。
    let local = source("serial", 1);
    let mut remote = source("serial", 1);
    remote.host_id = Id::try_from("remote").unwrap();
    remote.time_precision = TimePrecision {
        source: TimeSource::SampleClock,
        resolution_ns: 10.into(),
        sync_method: "round_trip".into(),
        offset_estimate_ns: Some(SignedDecimal::try_from("-2000000000").unwrap()),
        offset_error_ns: None,
        rtt_ns: Some(40.into()),
    };
    let remote_part = |seq: u64, start, bytes: &[u8], received: &str, error: Option<u64>| {
        let mut part = event("serial", 1, seq, "rx", start, bytes);
        let CaptureEntry::Event(row) = &mut part else {
            unreachable!()
        };
        row.host_id = remote.host_id.clone();
        row.time.clock_id = Id::try_from("sample-clock").unwrap();
        row.time.source_mono_ns = (9_007_199_254_740_992 + seq).into();
        row.time.source_wall_time = Some(Timestamp::try_from("2026-11-07T00:00:02Z").unwrap());
        row.time.received_wall_time = Timestamp::try_from(received).unwrap();
        row.time.precision = remote.time_precision.clone();
        row.time.precision.offset_error_ns = error.map(U64::from);
        part
    };
    let entries = [
        remote_part(1, 0, b"\xe4", "2026-11-07T00:00:01Z", None),
        event("serial", 1, 1, "rx", 0, b"A"),
        remote_part(2, 1, b"\xb8\xad", "2026-11-07T00:00:00Z", Some(0)),
    ];
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let capture = root.join("source");
    let mut writer =
        CaptureWriter::create(&capture, vec![local, remote], CaptureLimits::default()).unwrap();
    for (index, entry) in entries.iter().enumerate() {
        writer.push(entry.clone(), index as u64).unwrap();
    }
    writer.finish().unwrap();

    let mut replay = ReplayReader::open(&capture, ReplayMode::Fastest).unwrap();
    let records = replay.read(10, 0).unwrap().records;
    assert_eq!(records.len(), entries.len());
    for (item, expected) in records.into_iter().zip(&entries) {
        let ReplayRecord::Inline { record, .. } = item else {
            panic!("expected a small inline event");
        };
        assert_eq!(&record.entry, expected);
    }

    let rows = export_jsonl(&capture, &root.join("text.jsonl"));
    assert_eq!(text(&rows), "A中");
    let local = rows.iter().find(|row| row["text"] == "A").unwrap();
    assert_eq!(local["hostId"], "h");
    assert_eq!(local["eventTime"]["clockId"], "c");
    let joined = rows.iter().find(|row| row["text"] == "中").unwrap();
    assert_eq!(joined["hostId"], "remote");
    let spans = joined["sourceSpans"].as_array().unwrap();
    assert_eq!(spans.len(), 2);
    for (span, entry) in spans.iter().zip([&entries[0], &entries[2]]) {
        let CaptureEntry::Event(expected) = entry else {
            unreachable!()
        };
        assert_eq!(span["eventSeq"], json!(expected.event_seq));
        assert_eq!(span["eventTime"], json!(expected.time));
    }
    assert!(
        spans[0]["eventTime"]["precision"]
            .get("offsetErrorNs")
            .is_none()
    );
    assert_eq!(spans[0]["eventTime"]["sourceMonoNs"], "9007199254740993");
    assert_eq!(spans[1]["eventTime"]["precision"]["offsetErrorNs"], "0");
    assert_eq!(joined["eventTime"], spans[1]["eventTime"]);
    assert_eq!(
        joined["eventTime"]["precision"]["offsetEstimateNs"],
        "-2000000000"
    );

    let csv = root.join("text.csv");
    export_text_observed(&capture, &csv, TextExportFormat::Csv, |_| {}).unwrap();
    let output = std::fs::read_to_string(csv).unwrap();
    let mut lines = output.split_terminator("\r\n");
    let index = lines
        .next()
        .unwrap()
        .split(',')
        .position(|column| column == "sourceSpansJson")
        .unwrap();
    for expected in rows {
        let cells = read_csv_cells(lines.next().unwrap());
        assert_eq!(
            serde_json::from_str::<Value>(&cells[index]).unwrap(),
            expected["sourceSpans"]
        );
    }
    assert!(lines.next().is_none());
}

#[test]
fn csv_preserves_jsonl_rows_and_never_replaces_an_existing_export() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let capture = root.join("source");
    let csv = root.join("text.csv");
    let jsonl = root.join("text.jsonl");
    let session = "-source";
    let mut writer =
        CaptureWriter::create(&capture, vec![source(session, 1)], CaptureLimits::default())
            .unwrap();
    let reading = "=SUM(1,2)📟,\"\r\n";
    let split = "=SUM(1,2)".len() + 2;
    let gap = CaptureEntry::ReaderGap(Box::new(ReaderGap {
        host_id: Id::try_from("h").unwrap(),
        instance_epoch: 1.into(),
        session_id: Id::try_from(session).unwrap(),
        session_epoch: 1.into(),
        reason: ReaderGapReason::ReaderOverflow,
        missing_event_range: ByteRange {
            start: 4.into(),
            end: 5.into(),
        },
        missing_byte_ranges: None,
    }));
    for entry in [
        event(session, 1, 1, "rx", 0, &reading.as_bytes()[..split]),
        event(session, 1, 2, "tx_intent", 0, b"tx\t"),
        event(session, 1, 3, "rx", split, &reading.as_bytes()[split..]),
        gap,
    ] {
        writer.push(entry, 0).unwrap();
    }
    writer.finish().unwrap();
    let inside = capture.join("export.csv");
    let source_digest = fingerprint(&capture).unwrap();
    for format in [TextExportFormat::Jsonl, TextExportFormat::Csv] {
        let error = export_text_observed(&capture, &inside, format, |_| {}).unwrap_err();
        assert_eq!(error.code, "INVALID_ARGUMENT");
        assert!(!inside.exists());
        assert_eq!(fingerprint(&capture).unwrap(), source_digest);
    }
    export_text(&capture, &jsonl).unwrap();
    export_text_observed(&capture, &csv, TextExportFormat::Csv, |_| {}).unwrap();
    let output = std::fs::read_to_string(&csv).unwrap();
    let mut lines = output.split_terminator("\r\n");
    let columns: Vec<_> = lines.next().unwrap().split(',').collect();
    assert_eq!(
        columns,
        [
            "recordOrdinal",
            "volume",
            "recordOffset",
            "recordLength",
            "timestamp",
            "hostIdJson",
            "instanceEpoch",
            "sessionIdJson",
            "sessionEpoch",
            "direction",
            "byteStart",
            "byteEnd",
            "textJson",
            "hadReplacement",
            "sourceSpansJson",
            "entryJson",
            "deviceIdJson",
            "eventSeq",
            "configurationRevision",
            "eventTimeJson",
            "recorderMonoNs",
        ]
    );
    let original = std::fs::read_to_string(&jsonl).unwrap();
    let mut jsonl_rows = original.lines();
    let mut saw_formula_as_text = false;
    let mut saw_spanning_character = false;
    for line in lines {
        let cells = read_csv_cells(line);
        let expected: Value = serde_json::from_str(jsonl_rows.next().unwrap()).unwrap();
        assert_eq!(cells.len(), columns.len());
        for (column, cell) in columns.iter().zip(cells) {
            if let Some(key) = column.strip_suffix("Json") {
                if let Some(value) = expected.get(key) {
                    let parsed: Value = serde_json::from_str(&cell).unwrap();
                    assert_eq!(&parsed, value);
                    if key == "text" && parsed == "=SUM(1,2)" {
                        assert!(cell.starts_with("\"="));
                        saw_formula_as_text = true;
                    }
                    if key == "text" && parsed == "📟,\"\r\n" {
                        assert_eq!(expected["sourceSpans"].as_array().unwrap().len(), 2);
                        saw_spanning_character = true;
                    }
                } else {
                    assert!(cell.is_empty());
                }
            } else if let Some(value) = expected.get(*column) {
                assert_eq!(
                    cell,
                    value
                        .as_str()
                        .map_or_else(|| value.to_string(), str::to_owned)
                );
            } else {
                assert!(cell.is_empty());
            }
        }
    }
    assert!(jsonl_rows.next().is_none());
    assert!(saw_formula_as_text && saw_spanning_character);
    let error = export_text_observed(&capture, &csv, TextExportFormat::Csv, |_| {}).unwrap_err();
    assert_eq!(error.code, "TARGET_EXISTS");
    assert_eq!(std::fs::read_to_string(&csv).unwrap(), output);
}

fn read_csv_cells(line: &str) -> Vec<String> {
    let mut cells = vec![String::new()];
    let mut quoted = false;
    let mut input = line.chars().peekable();
    while let Some(character) = input.next() {
        match character {
            '"' if quoted && input.next_if_eq(&'"').is_some() => {
                cells.last_mut().unwrap().push('"')
            }
            '"' => quoted = !quoted,
            ',' if !quoted => cells.push(String::new()),
            character => cells.last_mut().unwrap().push(character),
        }
    }
    assert!(!quoted);
    cells
}
