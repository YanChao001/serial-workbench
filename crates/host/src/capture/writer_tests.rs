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
fn capture_checkpoint_failed_seal_retains_the_previously_verified_append_prefix() {
    let (_dir, path, mut original) = recording(CaptureFormat::Indexed);
    original.push(event(1), 1).unwrap();
    assert_eq!(original.finish().unwrap().watermarks.verified.get(), 1);
    let mut writer =
        CaptureWriter::append(&path, vec![source()], CaptureLimits::default()).unwrap();
    writer.push(event(2), 2).unwrap();
    writer.manifest.state = CaptureState::Finalizing;
    writer.checkpoint().unwrap();
    writer.file.take();
    writer.volume_index.take();
    let prefix = verify_directory(&path).unwrap().report.verified_prefix;
    assert_eq!(prefix.get(), 2);
    let target = path.join("manifest.json");
    let prior = path.with_file_name("prior.json");
    std::fs::rename(&target, &prior).unwrap();
    std::fs::create_dir(&target).unwrap();
    let error = writer
        .publish_verified(CaptureState::Complete, prefix, None)
        .unwrap_err();
    assert_eq!(error.code, "CAPTURE_IO_FAILED");
    assert_eq!(writer.summary().state, CaptureState::Finalizing);
    assert_eq!(writer.manifest.verified_prefix.get(), 1);
    std::fs::remove_dir(&target).unwrap();
    std::fs::rename(&prior, &target).unwrap();
    let failed = writer.fail();
    assert_eq!(failed.state, CaptureState::Failed);
    assert_eq!(failed.watermarks.synced, prefix);
    assert_eq!(failed.watermarks.verified.get(), 1);
    assert!(failed.source_fingerprint.is_none());
    let after = verify_directory(&path).unwrap();
    assert_eq!(after.manifest.verified_prefix.get(), 1);
    assert_eq!(after.manifest.watermarks, failed.watermarks);
    assert_eq!(after.report.verified_prefix, prefix);
}

#[test]
fn capture_checkpoint_failed_final_readback_does_not_publish_verified_watermarks() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
    writer.push(event(1), 1).unwrap();
    writer.manifest.state = CaptureState::Finalizing;
    writer.checkpoint().unwrap();
    writer.file.take();
    writer.volume_index.take();
    let prefix = verify_directory(&path).unwrap().report.verified_prefix;
    assert_eq!(prefix.get(), 1);
    std::fs::write(path.join(volume_name(1)), b"truncated").unwrap();
    assert!(
        writer
            .publish_verified(CaptureState::Complete, prefix, None)
            .is_err()
    );
    let failed = writer.fail();
    assert_eq!(failed.state, CaptureState::Failed);
    assert_eq!(failed.watermarks.verified.get(), 0);
    assert!(failed.source_fingerprint.is_none());
    let after = verify_directory(&path).unwrap();
    assert!(!after.report.container_complete);
    assert_eq!(after.manifest.verified_prefix.get(), 0);
    assert_eq!(after.report.verified_prefix.get(), 0);
}

#[test]
fn capture_checkpoint_host_failure_does_not_repeat_failed_writer_cleanup() {
    let (_dir, path, mut writer) = recording(CaptureFormat::Indexed);
    writer.push(event(1), 1).unwrap();
    let manifest = path.join("manifest.json");
    std::fs::rename(&manifest, path.with_file_name("previous.json")).unwrap();
    std::fs::create_dir(&manifest).unwrap();
    assert_eq!(
        writer
            .push_observed(event(2), 1_000_000_000, Some(2))
            .unwrap_err()
            .code,
        "CAPTURE_IO_FAILED"
    );
    let candidates = || {
        std::fs::read_dir(&path)
            .unwrap()
            .filter_map(|entry| {
                let path = entry.unwrap().path();
                path.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with(".pending-")
                    .then_some(path)
            })
            .collect::<std::collections::BTreeSet<_>>()
    };
    let before = candidates();
    assert_eq!(before.len(), 2);
    assert_eq!(writer.fail().state, CaptureState::Failed);
    assert_eq!(candidates(), before);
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

#[cfg(target_os = "linux")]
#[test]
#[ignore = "Requires a dedicated 4 MiB private tmpfs in a manual Linux CI job"]
fn linux_private_tmpfs_retains_synced_prefix_on_real_enospc() {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use std::{
        env, fs, io,
        os::{fd::AsRawFd, unix::fs::MetadataExt},
        sync::atomic::{AtomicBool, AtomicI32, Ordering},
    };

    const CAPACITY: u64 = 4 * 1024 * 1024;
    // 只查询已打开文件所在的文件系统，避免路径替换影响占位大小。
    fn free_bytes(file: &File) -> u64 {
        available_bytes(Path::new(&format!("/proc/self/fd/{}", file.as_raw_fd()))).unwrap()
    }

    struct Volume {
        file: File,
        filler: File,
        armed: Arc<AtomicBool>,
        errno: Arc<AtomicI32>,
    }
    impl Write for Volume {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if self.armed.swap(false, Ordering::SeqCst) {
                // 模拟其他写入在容量检查和数据卷写入之间抢占空间。故障必须来自数据卷本身。
                let free = free_bytes(&self.filler);
                assert!(free > bytes.len() as u64 && free <= CAPACITY);
                self.filler.write_all(&vec![0xa5; free as usize])?;
                assert_eq!(free_bytes(&self.file), 0);
            }
            self.file.write(bytes).inspect_err(|error| {
                self.errno
                    .store(error.raw_os_error().unwrap_or_default(), Ordering::SeqCst);
            })
        }
        fn flush(&mut self) -> io::Result<()> {
            self.file.flush()
        }
    }
    impl CaptureVolume for Volume {
        fn sync_all(&mut self) -> io::Result<()> {
            self.file.sync_all()
        }
        fn length(&self) -> io::Result<u64> {
            Ok(self.file.metadata()?.len())
        }
    }

    assert_eq!(env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    assert_eq!(
        env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    assert_eq!(
        env::var("GITHUB_EVENT_NAME").as_deref(),
        Ok("workflow_dispatch")
    );
    let root = PathBuf::from(env::var_os("SWB_TEST_ENOSPC_TMPFS").unwrap());
    let runner = fs::canonicalize(env::var_os("RUNNER_TEMP").unwrap()).unwrap();
    assert_eq!(root, root.canonicalize().unwrap());
    assert_eq!(root.parent(), Some(runner.as_path()));
    let mount = File::open(&root).unwrap();
    let meta = mount.metadata().unwrap();
    let uid = fs::metadata("/proc/self").unwrap().uid();
    assert_ne!(uid, 0);
    assert_eq!(meta.uid(), uid);
    assert_eq!(meta.mode() & 0o777, 0o700);
    let device = meta.dev();
    assert_ne!(device, runner.metadata().unwrap().dev());
    let mounts = fs::read_to_string("/proc/self/mountinfo").unwrap();
    assert!(
        mounts.lines().any(|line| {
            line.split_ascii_whitespace().nth(4) == root.to_str()
                && line.contains(" - tmpfs swb-capture-enospc ")
        }),
        "Expected the isolated capture tmpfs"
    );
    assert_eq!(free_bytes(&mount), CAPACITY);
    assert!(fs::read_dir(&root).unwrap().next().is_none());

    let work = tempfile::tempdir_in(&root).unwrap();
    let path = work.path().join("capture");
    // 在整个读回和另存期间保留占位文件，让原件所在文件系统持续满载。
    let filler = tempfile::tempfile_in(work.path()).unwrap();
    assert_eq!(filler.metadata().unwrap().dev(), device);
    let space = filler.try_clone().unwrap();
    let armed = Arc::new(AtomicBool::new(false));
    let errno = Arc::new(AtomicI32::new(0));
    let trigger = armed.clone();
    let observed = errno.clone();
    let mut writer = CaptureWriter::create_with_storage(
        &path,
        vec![CaptureSource {
            device_id: Some(id("memory")),
            ..source()
        }],
        CaptureLimits {
            reserve_bytes: 0,
            ..Default::default()
        },
        Arc::new(move |file| {
            assert_eq!(file.metadata().unwrap().dev(), device);
            Ok(Box::new(Volume {
                file,
                filler: space.try_clone().unwrap(),
                armed: trigger.clone(),
                errno: observed.clone(),
            }))
        }),
    )
    .unwrap();
    let rx = |seq, offset: u64, bytes: &[u8]| {
        let CaptureEntry::Event(mut raw) = event(seq) else {
            unreachable!()
        };
        raw.payload = RawPayload::Rx(RxPayload {
            bytes_base64: Bytes::try_from(STANDARD.encode(bytes)).unwrap(),
            byte_start: offset.into(),
            byte_end: (offset + bytes.len() as u64).into(),
            message: None,
        });
        CaptureEntry::Event(raw)
    };
    let first = rx(1, 0, b"abc");
    writer.push(first.clone(), 1_000_000_000).unwrap();
    let committed = writer.summary().watermarks;
    assert_eq!(
        committed,
        CaptureWatermarks {
            written: 1.into(),
            flushed: 1.into(),
            synced: 1.into(),
            verified: 0.into(),
        }
    );
    armed.store(true, Ordering::SeqCst);
    let error = writer
        .push(rx(2, 3, &[42; 16_384]), 1_000_000_001)
        .unwrap_err();
    assert_eq!(errno.load(Ordering::SeqCst), libc::ENOSPC);
    assert_eq!(error.code, "CAPTURE_IO_FAILED");
    let failed = writer.summary();
    assert_eq!(failed.state, CaptureState::Failed);
    assert!(!failed.container_complete);
    assert_eq!(failed.storage.unwrap().stop_reason, None);
    assert_eq!(failed.watermarks, committed);
    drop(writer);

    assert_eq!(free_bytes(&mount), 0);
    let mut scan = verify_directory(&path).unwrap();
    assert_eq!(scan.manifest.watermarks, committed);
    assert!(scan.report.recoverable);
    assert_eq!(scan.report.verified_prefix.get(), 1);
    scan.bind_files(&path).unwrap();
    assert_eq!(scan.read_verified_record(0).unwrap().entry, first);
    assert!(scan.read_verified_record(1).is_err());

    // 副本位于独立的普通临时目录，使用原有恢复逻辑和默认空间预留。
    let dest = tempfile::tempdir_in(&runner).unwrap();
    let copy = dest.path().join("recovered");
    let recovered =
        crate::capture::recovery::recover_directory(&path, &copy, &scan.report).unwrap();
    assert_eq!(recovered.state, CaptureState::Incomplete);
    assert_eq!(recovered.watermarks.verified.get(), 1);
    let mut saved = verify_directory(&copy).unwrap();
    assert!(saved.report.container_complete);
    assert_eq!(saved.report.verified_prefix.get(), 1);
    saved.bind_files(&copy).unwrap();
    assert_eq!(saved.read_verified_record(0).unwrap().entry, first);
    assert_eq!(fingerprint(&path).unwrap(), scan.report.source_fingerprint);
    assert_eq!(free_bytes(&mount), 0);
    drop(saved);
    dest.close().unwrap();
    drop(scan);
    drop(filler);
    work.close().unwrap();
    assert!(fs::read_dir(&root).unwrap().next().is_none());
    assert_eq!(free_bytes(&mount), CAPACITY);
    println!(
        "tmpfs_bytes={CAPACITY} os_error=ENOSPC host_error={} synced=1 verified_prefix=1 recovered=1 unchanged=true clean=true",
        error.code
    );
}
