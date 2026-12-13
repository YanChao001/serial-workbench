use super::*;
use crate::{capture::verify::verify_directory, files::references::PathGuard, test_support::id};

fn source() -> CaptureSource {
    CaptureSource {
        device_id: None,
        host_id: id("host"),
        instance_epoch: 1.into(),
        session_id: id("session"),
        session_epoch: 1.into(),
        configuration_digest: zero_digest(),
        configuration: SerialConfiguration::default(),
        time_precision: TimePrecision {
            source: TimeSource::HostRead,
            resolution_ns: 1.into(),
            sync_method: "none".into(),
            offset_estimate_ns: None,
            offset_error_ns: None,
            rtt_ns: None,
        },
    }
}

fn event(seq: u64) -> CaptureEntry {
    let source = source();
    CaptureEntry::Event(Box::new(RawEvent {
        host_id: source.host_id,
        instance_epoch: source.instance_epoch,
        session_id: source.session_id,
        session_epoch: source.session_epoch,
        event_seq: seq.into(),
        configuration_revision: 1.into(),
        time: EventTime {
            clock_id: id("clock"),
            source_mono_ns: seq.into(),
            received_wall_time: Timestamp::try_from("2026-11-07T00:00:00Z").unwrap(),
            precision: source.time_precision,
            source_wall_time: None,
        },
        payload: RawPayload::Lifecycle(JsonObject::default()),
    }))
}

fn gap(start: u64, end: u64) -> CaptureEntry {
    let source = source();
    CaptureEntry::ReaderGap(Box::new(ReaderGap {
        host_id: source.host_id,
        instance_epoch: source.instance_epoch,
        session_id: source.session_id,
        session_epoch: source.session_epoch,
        reason: ReaderGapReason::CapturePaused,
        missing_event_range: ByteRange {
            start: start.into(),
            end: end.into(),
        },
        missing_byte_ranges: None,
    }))
}

fn recording(format: CaptureFormat) -> (tempfile::TempDir, PathBuf, CaptureWriter) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().canonicalize().unwrap().join("timed");
    let mut source = source();
    if matches!(format, CaptureFormat::Provenance(_)) {
        source.device_id = Some(id("virtual"));
    }
    let writer = CaptureWriter::create_at_format(
        PathGuard::new(&path).unwrap(),
        vec![source],
        CaptureLimits {
            volume_duration_ns: 100,
            ..Default::default()
        },
        native_volume_opener(),
        format,
        None,
    )
    .unwrap();
    (dir, path, writer)
}

fn assert_volumes(path: &Path, starts: &[u64], timestamps: &[Option<u64>]) {
    let mut scan = verify_directory(path).unwrap();
    assert!(scan.report.container_complete);
    let volumes: Vec<_> = scan
        .manifest
        .volumes
        .iter()
        .map(|volume| volume.record_start.get())
        .collect();
    assert_eq!(volumes, starts);
    assert_eq!(scan.report.verified_prefix.get(), timestamps.len() as u64);
    scan.bind_files(path).unwrap();
    for (index, expected) in timestamps.iter().enumerate() {
        assert_eq!(scan.read_verified_stored(index).unwrap().1, *expected);
    }
}

#[test]
fn slow_disk_does_not_split_a_short_recording_or_delay_sync() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Provenance(CaptureMode::Raw));
    writer.push_observed(event(1), 5_000, Some(5_000)).unwrap();
    writer
        .push_observed(event(2), 1_000_005_000, Some(5_001))
        .unwrap();
    assert_eq!(writer.summary().watermarks.synced.get(), 2);
    writer.finish().unwrap();
    assert_volumes(&path, &[1], &[Some(0), Some(1)]);
}

#[test]
fn queued_batches_rotate_on_their_recorded_clock_even_if_drained_together() {
    let (_dir, path, mut writer) = recording(CaptureFormat::RecorderClock);
    for (index, observed) in [5000, 5100, 5090, 5199, 5200].into_iter().enumerate() {
        writer
            .push_observed(event(index as u64 + 1), 6000, Some(observed))
            .unwrap();
    }
    writer.finish().unwrap();
    assert_volumes(
        &path,
        &[1, 2, 5],
        &[Some(0), Some(100), Some(100), Some(199), Some(200)],
    );
}

#[test]
fn legacy_rotation_still_uses_write_time_from_the_first_record() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Legacy);
    writer.push_observed(event(1), 5000, Some(5)).unwrap();
    writer.push_observed(event(2), 5100, Some(6)).unwrap();
    writer.finish().unwrap();
    assert_volumes(&path, &[1, 2], &[None, None]);
}

#[test]
fn appended_gap_starts_a_new_volume_without_counting_the_paused_interval() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
    writer.push(event(1), 5000).unwrap();
    writer.push(event(2), 5050).unwrap();
    writer.finish().unwrap();
    let (mut writer, _) = CaptureWriter::append_at_positions(
        PathGuard::new(&path).unwrap(),
        vec![source()],
        CaptureLimits {
            volume_duration_ns: 100,
            ..Default::default()
        },
        native_volume_opener(),
        Some(vec![4.into()]),
        None,
    )
    .unwrap();
    writer.push(event(5), 50_000).unwrap();
    writer.push(event(6), 50_100).unwrap();
    writer.finish().unwrap();
    assert_volumes(
        &path,
        &[1, 3, 5],
        &[Some(0), Some(50), Some(50), Some(50), Some(150)],
    );
}

#[test]
fn raw_gap_can_start_midstream_and_continue_with_consecutive_pauses() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
    for entry in [gap(40, 42), event(42), gap(43, 46), gap(46, 48), event(48)] {
        writer.push(entry, 0).unwrap();
    }
    let summary = writer.finish().unwrap();
    assert!(!summary.source_continuous);
    assert_volumes(&path, &[1], &[Some(0); 5]);
}

#[test]
fn raw_gap_cannot_hide_missing_events_or_move_the_cursor_backwards() {
    for first_missing in [12, 5, 10] {
        let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
        writer.push(event(10), 0).unwrap();
        writer.push(gap(first_missing, 14), 0).unwrap();
        writer.push(event(14), 0).unwrap();
        assert_eq!(writer.finish().unwrap_err().code, "CAPTURE_INCOMPLETE");
        let scan = verify_directory(&path).unwrap();
        assert_eq!(scan.report.verified_prefix.get(), 1);
    }
}

#[test]
fn raw_gap_requires_a_positive_nonempty_event_range() {
    for entry in [gap(0, 1), gap(2, 2), gap(3, 2), event(0)] {
        assert!(CaptureFormat::Indexed.validate_entry(&entry).is_err());
    }
}

#[test]
fn raw_sequence_cannot_wrap_to_another_event() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
    writer.push(event(u64::MAX), 0).unwrap();
    writer.push(event(1), 0).unwrap();
    assert_eq!(writer.finish().unwrap_err().code, "CAPTURE_INCOMPLETE");
    assert_eq!(
        verify_directory(&path)
            .unwrap()
            .report
            .verified_prefix
            .get(),
        1
    );
}
