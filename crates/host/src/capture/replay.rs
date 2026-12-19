use super::{
    format::*,
    recorded_peer::RecordedPeer,
    verify::{index_replay_directory, read_record_bytes},
};
use crate::files::references::RecordBudget;
use serial_workbench_core::*;
use serial_workbench_ipc::frame::encoded_length;
use std::path::{Path, PathBuf};

type RecordFit = HostResult<Option<(ReplayRecord, usize)>>;

const REPLAY_SESSION_PREFIX: &str = "replay-";

pub(crate) fn is_replay_session_id(id: &Id) -> bool {
    id.as_str().starts_with(REPLAY_SESSION_PREFIX)
}

#[path = "fixture.rs"]
pub mod fixture;

#[path = "search.rs"]
mod search;
#[path = "replay_search_service.rs"]
mod search_service;

/// 纯文件读者；类型不持有设备、TX 仲裁器或 Transport。
pub struct ReplayReader {
    archive: Arc<ReplayArchive>,
    capture_id: Id,
    configuration: SerialConfiguration,
    generation: U64,
    mixed_source_clocks: bool,
    playback: Playback,
}

struct ReplayArchive {
    path: PathBuf,
    format: CaptureFormat,
    index: CaptureIndex,
    record_digests: Vec<[u8; 32]>,
    search_directions: Vec<Option<Direction>>,
    sources: Vec<CaptureSource>,
    directory_identity: String,
    peer_eligible: bool,
    _guard: crate::files::references::PathGuard,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ReplayReadMode {
    Batch,
    Step,
    Inspect,
}

#[derive(Clone, Copy)]
struct Playback {
    position: usize,
    rate: ReplayRate,
    paused: bool,
    anchor: Option<PlaybackAnchor>,
    last_now: u64,
    breakpoint_record: Option<U64>,
    breakpoint_hit: bool,
}

#[derive(Clone, Copy)]
struct PlaybackAnchor {
    // 以百分之一纳秒保留切换速率时的进度。
    source: u128,
    host_ns: u64,
}
impl PlaybackAnchor {
    fn new(source_ns: u64, host_ns: u64) -> Self {
        Self {
            source: u128::from(source_ns) * 100,
            host_ns,
        }
    }

    fn source_at(self, now: u64, speed_percent: u16) -> u128 {
        self.source + u128::from(now.saturating_sub(self.host_ns)) * u128::from(speed_percent)
    }
}
impl Playback {
    fn rebase(&mut self, now: u64) {
        if let Some(anchor) = &mut self.anchor {
            if !self.paused
                && let ReplayRate::Timed { speed_percent } = self.rate
            {
                anchor.source = anchor.source_at(now, speed_percent);
            }
            anchor.host_ns = now;
        }
        self.last_now = now;
    }

    fn pause_at(&mut self, paused: bool, now: u64) {
        self.rebase(now);
        self.paused = paused;
    }

    fn pause_on_record(&mut self, source_time: Option<u64>, now: u64) {
        self.pause_at(true, now);
        if let Some(source_ns) = source_time {
            self.anchor = Some(PlaybackAnchor::new(source_ns, now));
        }
    }

    fn state(self) -> ReplayPlaybackState {
        ReplayPlaybackState {
            rate: self.rate,
            paused: self.paused,
            breakpoint_record: self.breakpoint_record,
            breakpoint_hit: self.paused && self.breakpoint_hit,
        }
    }
}

impl ReplayReader {
    pub fn open(path: &Path, mode: ReplayMode) -> HostResult<Self> {
        Self::open_with_budget(path, mode, None)
    }
    fn open_with_budget(
        path: &Path,
        mode: ReplayMode,
        interactive_budget: Option<u64>,
    ) -> HostResult<Self> {
        let guard = crate::files::references::PathGuard::new(path)?;
        let scan = index_replay_directory(path, interactive_budget)?;
        if !scan.report.container_complete
            || !(scan.manifest.state == CaptureState::Complete
                || scan.manifest.state == CaptureState::Incomplete
                    && scan.manifest.recovered_from.is_some())
        {
            return Err(if interactive_budget.is_some() {
                HostError::new(
                    "REPLAY_PEER_INELIGIBLE",
                    "Interactive replay requires a complete single-source raw recording",
                )
            } else {
                HostError::new(
                    "CAPTURE_INCOMPLETE",
                    "Recover the verified prefix before replay",
                )
            });
        }
        if mode == ReplayMode::OriginalTiming
            && scan.format == CaptureFormat::Legacy
            && scan.mixed_source_clocks
        {
            return Err(replay_clock_unavailable());
        }
        let configuration = scan
            .manifest
            .streams
            .first()
            .map(|stream| stream.configuration.clone())
            .unwrap_or_default();
        Ok(Self {
            archive: Arc::new(ReplayArchive {
                path: path.to_path_buf(),
                format: scan.format,
                index: scan.index,
                record_digests: scan.record_digests,
                search_directions: scan.search_directions,
                directory_identity: crate::files::references::directory_identity(path)?,
                peer_eligible: scan.manifest.state == CaptureState::Complete
                    && scan.manifest.recovered_from.is_none()
                    && scan.manifest.streams.len() == 1
                    && scan.format.mode() != CaptureMode::Redacted,
                sources: scan.manifest.streams,
                _guard: guard,
            }),
            capture_id: scan.manifest.capture_id,
            configuration,
            generation: 1.into(),
            mixed_source_clocks: scan.mixed_source_clocks,
            playback: Playback {
                position: 0,
                rate: mode.into(),
                paused: false,
                anchor: None,
                last_now: 0,
                breakpoint_record: None,
                breakpoint_hit: false,
            },
        })
    }
    fn verify_recorded_peer_budget(&self) -> HostResult<()> {
        if !self.archive.peer_eligible {
            return Err(HostError::new(
                "REPLAY_PEER_INELIGIBLE",
                "Interactive replay requires a complete single-source raw recording",
            ));
        }
        let mut encoded_bytes_left = 4 * 1024 * 1024_u64;
        for entry in &self.archive.index.records {
            encoded_bytes_left = encoded_bytes_left
                .checked_sub(entry.length.get())
                .ok_or_else(super::recorded_peer::limit)?;
        }
        if self.archive.index.records.len() > super::recorded_peer::MAX_RECORDS {
            return Err(super::recorded_peer::limit());
        }
        self.archive.ensure_directory()
    }

    fn recorded_peer(&self) -> HostResult<RecordedPeer> {
        self.verify_recorded_peer_budget()?;
        let peer =
            RecordedPeer::from_records((0..self.archive.index.records.len()).map(|position| {
                self.archive
                    .read_verified_record(position)
                    .map(|(record, _, _)| record)
            }))?;
        self.archive.ensure_directory()?;
        Ok(peer)
    }

    pub fn read(&mut self, max: usize, now: u64) -> HostResult<ReplayReadResult> {
        self.read_limited(max, 256 * 1024, now)
    }
    pub fn read_limited(
        &mut self,
        max: usize,
        max_bytes: usize,
        now: u64,
    ) -> HostResult<ReplayReadResult> {
        self.read_with_references(
            max,
            max_bytes,
            now,
            ReplayReadMode::Batch,
            false,
            file_reference_required,
        )
    }

    pub fn step(&mut self, now: u64) -> HostResult<ReplayReadResult> {
        self.read_with_references(
            1,
            256 * 1024,
            now,
            ReplayReadMode::Step,
            true,
            file_reference_required,
        )
    }

    fn reply(
        &self,
        playback: Playback,
        records: Vec<ReplayRecord>,
        report_playback: bool,
    ) -> ReplayReadResult {
        ReplayReadResult {
            mode: self.archive.format.mode(),
            records,
            reader_generation: self.generation,
            next_record: (playback.position as u64 + 1).into(),
            at_end: playback.position == self.archive.index.records.len(),
            playback: report_playback.then(|| playback.state()),
            archive_total_records: None,
        }
    }

    fn read_archive(
        &self,
        range: ReplayArchiveRange,
        max: usize,
        max_bytes: usize,
        mut publish: impl FnMut(U64, &[u8], RecordBudget) -> RecordFit,
    ) -> HostResult<ReplayReadResult> {
        validate_read_budget(max, max_bytes)?;
        let total = self.archive.index.records.len();
        let (ordinal, backwards) = match range {
            ReplayArchiveRange::From { record } => (record, false),
            ReplayArchiveRange::Before { record } => (record, true),
        };
        if ordinal.get() == 0 || ordinal.get() > total as u64 + 1 {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Replay archive position is outside the capture",
            ));
        }

        let edge = ordinal.get() as usize - 1;
        let count = max.min(if backwards { edge } else { total - edge });
        self.archive.ensure_directory()?;
        let mut result = ReplayReadResult {
            mode: self.archive.format.mode(),
            records: Vec::new(),
            reader_generation: self.generation,
            next_record: ordinal,
            at_end: edge == total,
            playback: None,
            archive_total_records: Some((total as u64).into()),
        };
        let mut records = Vec::with_capacity(count);
        let mut used = 0;
        for offset in 0..count {
            let position = if backwards {
                edge - 1 - offset
            } else {
                edge + offset
            };
            let (record, _, json) = self.archive.read_verified_record(position)?;
            let next = if backwards { edge } else { position + 1 };
            result.next_record = (next as u64 + 1).into();
            result.at_end = next == total;
            let overhead = encoded_length(&result, max_bytes).map_err(|_| reply_limit())?;
            let remaining = max_bytes.saturating_sub(used + records.len() + overhead);
            let device_id = SourceIdentity::entry(&record.entry)
                .device_id(&self.archive.sources)
                .cloned();
            let Some((record, size)) = bounded_replay_record(
                record,
                &json,
                device_id,
                remaining,
                records.is_empty(),
                &mut publish,
            )?
            else {
                break;
            };
            used += size;
            records.push(record);
        }
        self.archive.ensure_directory()?;
        if backwards {
            records.reverse();
        } else {
            let next = edge + records.len();
            result.next_record = (next as u64 + 1).into();
            result.at_end = next == total;
        }
        result.records = records;
        validate_reply_budget(&result, max_bytes)?;
        Ok(result)
    }

    fn read_with_references(
        &mut self,
        max: usize,
        max_bytes: usize,
        now: u64,
        mode: ReplayReadMode,
        report_playback: bool,
        mut publish: impl FnMut(U64, &[u8], RecordBudget) -> RecordFit,
    ) -> HostResult<ReplayReadResult> {
        validate_read_budget(max, max_bytes)?;
        self.archive.ensure_directory()?;
        let mut playback = self.playback;
        if mode != ReplayReadMode::Inspect {
            playback.last_now = now;
        }
        let limit = match mode {
            ReplayReadMode::Batch => max,
            ReplayReadMode::Step => 1,
            ReplayReadMode::Inspect => 0,
        };
        let single_step = mode == ReplayReadMode::Step;
        let mut records = Vec::new();
        let mut used = 0usize;
        while (single_step || !playback.paused)
            && records.len() < limit
            && playback.position < self.archive.index.records.len()
        {
            let (record, observed, json) = self.archive.read_verified_record(playback.position)?;
            let source_time = if self.mixed_source_clocks
                || self.archive.format.mode() == CaptureMode::Redacted
            {
                observed
            } else {
                record_time(&record)
            };
            if !single_step
                && let (ReplayRate::Timed { speed_percent }, Some(source_ns)) =
                    (playback.rate, source_time)
            {
                let anchor = playback
                    .anchor
                    .get_or_insert_with(|| PlaybackAnchor::new(source_ns, now));
                if u128::from(source_ns) * 100 > anchor.source_at(now, speed_percent) {
                    break;
                }
            }

            let ordinal = record.record_ordinal;
            if !single_step
                && playback.breakpoint_record == Some(ordinal)
                && !playback.breakpoint_hit
            {
                playback.pause_on_record(source_time, now);
                playback.breakpoint_hit = true;
                break;
            }

            let mut advanced = playback;
            advanced.position += 1;
            advanced.breakpoint_hit = false;
            if single_step {
                advanced.pause_on_record(source_time, now);
            }

            let envelope = self.reply(advanced, vec![], report_playback);
            let overhead = encoded_length(&envelope, max_bytes).map_err(|_| reply_limit())?;
            let remaining = max_bytes.saturating_sub(used + records.len() + overhead);
            let device_id = SourceIdentity::entry(&record.entry)
                .device_id(&self.archive.sources)
                .cloned();
            let Some((record, size)) = bounded_replay_record(
                record,
                &json,
                device_id,
                remaining,
                records.is_empty(),
                &mut publish,
            )?
            else {
                break;
            };
            used += size;
            records.push(record);
            playback = advanced;
        }
        self.archive.ensure_directory()?;
        if single_step && records.is_empty() {
            playback.pause_at(true, now);
        }
        let result = self.reply(
            playback,
            records,
            report_playback || mode == ReplayReadMode::Inspect,
        );
        validate_reply_budget(&result, max_bytes)?;
        self.playback = playback;
        Ok(result)
    }
}

fn validate_read_budget(max: usize, max_bytes: usize) -> HostResult<()> {
    if max == 0 || max > 100 || max_bytes == 0 || max_bytes > 1024 * 1024 {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Invalid replay read budget",
        ));
    }
    Ok(())
}

fn validate_reply_budget(result: &ReplayReadResult, max_bytes: usize) -> HostResult<()> {
    encoded_length(result, max_bytes)
        .map(|_| ())
        .map_err(|_| reply_limit())
}

fn reply_limit() -> HostError {
    HostError::new(
        "LIMIT_EXCEEDED",
        "Replay reply exceeds requested batch budget",
    )
}

fn bounded_replay_record(
    record: CaptureRecord,
    json: &[u8],
    device_id: Option<Id>,
    remaining: usize,
    first: bool,
    publish: &mut impl FnMut(U64, &[u8], RecordBudget) -> RecordFit,
) -> RecordFit {
    let fitted = fit_record(record, device_id, remaining, |ordinal, budget| {
        if first {
            publish(ordinal, json, budget)
        } else {
            Ok(None)
        }
    })?;
    if first && fitted.is_none() {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "Replay reference exceeds requested batch budget",
        ));
    }
    Ok(fitted)
}

/// 先尝试内联。回放仅首条允许引用，末段查询则允许任意位置使用引用。
pub(super) fn fit_record(
    record: CaptureRecord,
    device_id: Option<Id>,
    remaining: usize,
    reference: impl FnOnce(U64, RecordBudget) -> RecordFit,
) -> RecordFit {
    if remaining == 0 {
        return Ok(None);
    }
    let budget = RecordBudget {
        remaining,
        device_id,
    };
    let ordinal = record.record_ordinal;
    if let Some(inline) = budget.fit(ReplayRecord::Inline {
        record,
        device_id: None,
    }) {
        return Ok(Some(inline));
    }
    reference(ordinal, budget)
}

impl ReplayArchive {
    fn ensure_directory(&self) -> HostResult<()> {
        if crate::files::references::directory_identity(&self.path)? != self.directory_identity {
            return Err(changed());
        }
        Ok(())
    }

    fn read_verified_record(
        &self,
        position: usize,
    ) -> HostResult<(CaptureRecord, Option<u64>, Vec<u8>)> {
        let location = self.index.records.get(position).ok_or_else(changed)?;
        let decoded = read_record_bytes(&self.path, location, self.format)?;
        self.ensure_record_digest(position, &decoded.frame.digest)?;
        Ok((decoded.record, decoded.frame.observed, decoded.frame.json))
    }

    fn ensure_record_digest(&self, position: usize, digest: &[u8; 32]) -> HostResult<()> {
        if self.record_digests.get(position) != Some(digest) {
            return Err(changed());
        }
        Ok(())
    }
}

impl ReplayReader {
    pub fn seek(&mut self, ordinal: U64, now: u64) -> HostResult<()> {
        if ordinal.get() == 0 || ordinal.get() > self.archive.index.records.len() as u64 + 1 {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Replay seek is outside the capture",
            ));
        }
        self.generation = self.generation.checked_next()?;
        self.playback.position = ordinal.get() as usize - 1;
        self.playback.anchor = None;
        self.playback.last_now = now;
        self.playback.breakpoint_hit = false;
        Ok(())
    }

    pub fn pause(&mut self, paused: bool) {
        self.pause_at(paused, self.playback.last_now)
    }

    pub fn pause_at(&mut self, paused: bool, now: u64) {
        self.playback.pause_at(paused, now);
    }

    pub fn set_rate(&mut self, rate: ReplayRate, now: u64) -> HostResult<()> {
        if matches!(rate, ReplayRate::Timed { .. })
            && self.archive.format == CaptureFormat::Legacy
            && self.mixed_source_clocks
        {
            return Err(replay_clock_unavailable());
        }
        if let ReplayRate::Timed { speed_percent } = rate
            && !(25..=400).contains(&speed_percent)
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Replay speed must be between 25% and 400%",
            ));
        }
        self.playback.rebase(now);
        if self.playback.rate == ReplayRate::Fastest || rate == ReplayRate::Fastest {
            self.playback.anchor = None;
        }
        self.playback.rate = rate;
        Ok(())
    }

    pub fn set_breakpoint(&mut self, record: Option<U64>) -> HostResult<()> {
        if let Some(ordinal) = record
            && (ordinal.get() == 0 || ordinal.get() > self.archive.index.records.len() as u64)
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Replay breakpoint is outside the capture",
            ));
        }
        if record != self.playback.breakpoint_record {
            self.playback.breakpoint_record = record;
            self.playback.breakpoint_hit = false;
        }
        Ok(())
    }
}

fn replay_clock_unavailable() -> HostError {
    HostError::new(
        "REPLAY_CLOCK_UNAVAILABLE",
        "The recording has no common source clock. Use fastest playback or single-step.",
    )
}

fn file_reference_required(_: U64, _: &[u8], _: RecordBudget) -> RecordFit {
    Err(HostError::new(
        "LIMIT_EXCEEDED",
        "Replay record requires a file reference",
    ))
}

#[cfg(test)]
mod format_tests {
    use super::*;
    use crate::capture::writer::{CaptureLimits, CaptureWriter, native_volume_opener};

    fn mixed_clock_capture(format: CaptureFormat) -> (tempfile::TempDir, std::path::PathBuf) {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().canonicalize().unwrap().join("capture");
        let hosts = ["first", "second"];
        let sources = hosts
            .iter()
            .map(|&host| CaptureSource {
                device_id: None,
                host_id: Id::try_from(host).unwrap(),
                instance_epoch: 1.into(),
                session_id: Id::try_from("legacy").unwrap(),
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
            })
            .collect();
        let mut writer = CaptureWriter::create_at_format(
            crate::files::references::PathGuard::new(&path).unwrap(),
            sources,
            CaptureLimits::default(),
            native_volume_opener(),
            format,
            None,
        )
        .unwrap();
        for host in hosts {
            let event = serde_json::json!({
                "hostId": host, "instanceEpoch": "1", "sessionId": "legacy", "sessionEpoch": "1",
                "eventSeq": "1", "configurationRevision": "1",
                "time": {
                    "clockId": host, "sourceMonoNs": "1", "receivedWallTime": "2026-11-21T00:00:00Z",
                    "precision": {"source": "host_read", "resolutionNs": "1", "syncMethod": "none"}
                },
                "kind": "lifecycle", "payload": {"note": "legacy"}
            });
            writer
                .push(
                    CaptureEntry::Event(serde_json::from_value(event).unwrap()),
                    0,
                )
                .unwrap();
        }
        writer.finish().unwrap();
        (directory, path)
    }

    #[test]
    fn legacy_mixed_clocks_keep_exact_order_without_a_recorder_timeline() {
        let (_directory, path) = mixed_clock_capture(CaptureFormat::Legacy);
        let unavailable = ReplayReader::open(&path, ReplayMode::OriginalTiming)
            .err()
            .unwrap();
        assert_eq!(unavailable.code, "REPLAY_CLOCK_UNAVAILABLE");
        let mut reader = ReplayReader::open(&path, ReplayMode::Fastest).unwrap();
        assert_eq!(
            reader
                .set_rate(ReplayRate::Timed { speed_percent: 100 }, 0)
                .unwrap_err()
                .code,
            "REPLAY_CLOCK_UNAVAILABLE",
        );
        assert_eq!(reader.step(0).unwrap().next_record, U64::from(2));
        assert!(reader.step(0).unwrap().at_end);
    }

    #[test]
    fn indexed_append_checks_capacity_before_creating_volume_for_gap() {
        let (_directory, path) = mixed_clock_capture(CaptureFormat::Indexed);
        let before = crate::capture::verify::verify_directory(&path).unwrap();
        let positions = vec![3.into(), 1.into()];
        for limits in [
            CaptureLimits {
                max_records: 2,
                ..CaptureLimits::default()
            },
            CaptureLimits {
                capacity_bytes: 1,
                ..CaptureLimits::default()
            },
        ] {
            let result = CaptureWriter::append_at_positions(
                crate::files::references::PathGuard::new(&path).unwrap(),
                before.manifest.streams.clone(),
                limits,
                native_volume_opener(),
                Some(positions.clone()),
                None,
            );
            assert_eq!(result.err().unwrap().code, "CAPTURE_IO_FAILED");
            assert_eq!(
                fingerprint(&path).unwrap(),
                before.report.source_fingerprint
            );
        }
        let (writer, _) = CaptureWriter::append_at_positions(
            crate::files::references::PathGuard::new(&path).unwrap(),
            before.manifest.streams,
            CaptureLimits::default(),
            native_volume_opener(),
            Some(positions),
            None,
        )
        .unwrap();
        let summary = writer.finish().unwrap();
        assert_eq!(summary.watermarks.verified.get(), 3);
        assert!(!summary.source_continuous);

        // Use the size of the successful append to exercise the narrow gap
        // between the original manifest budget and the one with another volume.
        let data_and_index_bytes: u64 = std::fs::read_dir(&path)
            .unwrap()
            .map(|entry| entry.unwrap())
            .filter(|entry| entry.file_name() != "manifest.json")
            .map(|entry| entry.metadata().unwrap().len())
            .sum();
        let (_tight_directory, tight_path) = mixed_clock_capture(CaptureFormat::Indexed);
        let mut prior = crate::capture::verify::verify_directory(&tight_path).unwrap();
        prior.manifest.state = CaptureState::Recording;
        let capacity_bytes =
            data_and_index_bytes + serde_json::to_vec(&prior.manifest).unwrap().len() as u64 + 512;
        let result = CaptureWriter::append_at_positions(
            crate::files::references::PathGuard::new(&tight_path).unwrap(),
            prior.manifest.streams,
            CaptureLimits {
                capacity_bytes,
                ..CaptureLimits::default()
            },
            native_volume_opener(),
            Some(vec![3.into(), 1.into()]),
            None,
        );
        assert_eq!(result.err().unwrap().code, "CAPTURE_IO_FAILED");
        assert_eq!(
            fingerprint(&tight_path).unwrap(),
            prior.report.source_fingerprint
        );
    }

    #[test]
    fn legacy_recorder_clock_capture_still_replays_and_appends_as_json_index() {
        let (_directory, path) = mixed_clock_capture(CaptureFormat::RecorderClock);
        let before = crate::capture::verify::verify_directory(&path).unwrap();
        assert!(before.report.container_complete);
        let summary =
            CaptureWriter::append(&path, before.manifest.streams, CaptureLimits::default())
                .unwrap()
                .finish()
                .unwrap();
        assert_eq!(summary.watermarks.verified.get(), 2);
        let index: CaptureIndex = read_json(&path.join("index.json")).unwrap();
        assert_eq!(index.format_version, "0.2");
        assert_eq!(index.records.len(), 2);
        let mut reader = ReplayReader::open(&path, ReplayMode::OriginalTiming).unwrap();
        assert!(reader.read(2, 0).unwrap().at_end);
    }
}

use crate::{
    auth::{AuthenticatedActor, HostIdentity},
    files::FileService,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

#[derive(Clone)]
pub struct ReplayService {
    files: FileService,
    identity: HostIdentity,
    clock: Arc<dyn Clock>,
    sessions: Arc<Mutex<HashMap<Id, Arc<Mutex<ReplaySession>>>>>,
    slots: Arc<tokio::sync::Semaphore>,
    searches: search_service::ReplaySearches,
}
struct ReplaySession {
    source: ObjectRef,
    peer_owner: Option<(Id, Id)>,
    lan_reader: Option<(Id, Id)>,
    snapshot: SessionSnapshot,
    reader: Option<ReplayReader>,
    peer: Option<InteractiveReplay>,
    slot: Option<tokio::sync::OwnedSemaphorePermit>,
}
struct InteractiveReplay {
    matcher: RecordedPeer,
    progress: ReplayPeerProgress,
    responses: Vec<ReplayPeerResponse>,
}

enum ReplayContent {
    Passive(ReplayReader, Option<(Id, Id)>),
    Interactive(RecordedPeer),
}

impl ReplayService {
    pub fn new(files: FileService, identity: HostIdentity, clock: Arc<dyn Clock>) -> Self {
        Self {
            files,
            identity,
            clock,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            slots: Arc::new(tokio::sync::Semaphore::new(16)),
            searches: search_service::ReplaySearches::default(),
        }
    }
    pub fn owns(&self, id: &Id) -> bool {
        self.sessions
            .lock()
            .is_ok_and(|sessions| sessions.contains_key(id))
    }
    fn reserve(&self) -> HostResult<tokio::sync::OwnedSemaphorePermit> {
        self.slots
            .clone()
            .try_acquire_owned()
            .map_err(|_| HostError::new("LIMIT_EXCEEDED", "Replay session budget exhausted"))
    }

    fn read_source(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        mode: ReplayMode,
        budget: Option<u64>,
    ) -> HostResult<(ObjectRef, ReplayReader)> {
        let guard = if let Some(budget) = budget {
            self.files.resolve_replay_source(reference, actor, budget)?
        } else {
            self.files.resolve(reference, actor, false)?
        };
        let fixed = self.files.metadata(reference, actor)?.file_ref;
        if fixed.revision.is_none() {
            return Err(HostError::new(
                "CAPTURE_INCOMPLETE",
                "Capture has not published a fixed content revision",
            ));
        }
        let reader = ReplayReader::open_with_budget(guard.checked_path(), mode, budget)?;
        Ok((fixed, reader))
    }

    pub async fn open(
        &self,
        params: ReplayOpenParams,
        actor: &AuthenticatedActor,
        auth: &crate::auth::AuthService,
    ) -> HostResult<OpenResult> {
        self.open_before_commit(params, actor, auth, || Ok(()))
            .await
    }

    pub(crate) async fn open_before_commit(
        &self,
        params: ReplayOpenParams,
        actor: &AuthenticatedActor,
        auth: &crate::auth::AuthService,
        check_cancelled: impl FnOnce() -> HostResult<()> + Send + 'static,
    ) -> HostResult<OpenResult> {
        let slot = self.reserve()?;
        let service = self.clone();
        let actor = actor.clone();
        let auth = auth.clone();
        super::blocking(move || {
            let authorization = auth.snapshot(&actor)?;
            let stamp = authorization.capture_grants();
            let lan_reader = authorization
                .is_lan_peer()
                .then(|| (actor.id().clone(), actor.client_id().clone()));
            let (source, reader) =
                service.read_source(&params.capture_ref, &actor, params.mode, None)?;
            service
                .files
                .authorization_target(&source, &actor, "content.read")?;
            let publish = || {
                check_cancelled()?;
                service.publish_session(
                    source,
                    &actor,
                    reader.capture_id.clone(),
                    reader.configuration.clone(),
                    ReplayContent::Passive(reader, lan_reader),
                    slot,
                )
            };
            match stamp {
                Some(stamp) => auth.commit_grant_stamp(&stamp, publish),
                None => publish(),
            }
        })
        .await
    }

    pub(crate) async fn open_peer(
        &self,
        params: ReplayPeerOpenParams,
        actor: &AuthenticatedActor,
        auth: &crate::auth::AuthService,
        check_cancelled: impl FnOnce() -> HostResult<()> + Send + 'static,
    ) -> HostResult<OpenResult> {
        let slot = self.reserve()?;
        let service = self.clone();
        let actor = actor.clone();
        let auth = auth.clone();
        super::blocking(move || {
            let stamp = auth.capture_grants(&actor)?;
            let (source, reader) = service.read_source(
                &params.capture_ref,
                &actor,
                ReplayMode::Fastest,
                Some(REPLAY_PEER_SOURCE_BYTES),
            )?;
            let peer = reader.recorded_peer()?;
            service
                .files
                .resolve_replay_source(&source, &actor, REPLAY_PEER_SOURCE_BYTES)?;
            let publish = || {
                check_cancelled()?;
                service.publish_session(
                    source,
                    &actor,
                    reader.capture_id,
                    reader.configuration,
                    ReplayContent::Interactive(peer),
                    slot,
                )
            };
            match stamp {
                Some(stamp) => auth.commit_grant_stamp(&stamp, publish),
                None => publish(),
            }
        })
        .await
    }

    fn publish_session(
        &self,
        source: ObjectRef,
        actor: &AuthenticatedActor,
        capture_id: Id,
        configuration: SerialConfiguration,
        content: ReplayContent,
        slot: tokio::sync::OwnedSemaphorePermit,
    ) -> HostResult<OpenResult> {
        let (suffix, owner, lan_reader, reader, peer) = match content {
            ReplayContent::Passive(reader, lan_reader) => {
                ("", None, lan_reader, Some(reader), None)
            }
            ReplayContent::Interactive(matcher) => {
                let progress = ReplayPeerProgress {
                    revision: 1.into(),
                    completed_turns: 0.into(),
                    remaining_request_bytes: (matcher.initial_request_bytes() as u64).into(),
                    response_start: 0.into(),
                    response_count: (matcher.preamble().len() as u64).into(),
                    at_end: false,
                };
                let responses = matcher.preamble().to_vec();
                (
                    "peer-",
                    Some((actor.id().clone(), actor.client_id().clone())),
                    None,
                    None,
                    Some(InteractiveReplay {
                        matcher,
                        progress,
                        responses,
                    }),
                )
            }
        };
        let id = Id::try_from(
            format!("{REPLAY_SESSION_PREFIX}{suffix}{}", uuid::Uuid::new_v4()).as_str(),
        )?;
        let snapshot = SessionSnapshot {
            reconnect: None,
            session_id: id.clone(),
            device_id: capture_id,
            session_epoch: 1.into(),
            revision: 1.into(),
            configuration_revision: 1.into(),
            state: SessionState::Open,
            configuration,
            read_only: true,
            tx_gate: TxGate::Ready,
            control_state: ControlState::Clear,
            capabilities: TransportCapabilities {
                semantics: TransportSemantics::Stream,
                configuration: false,
                dtr: false,
                rts: false,
                finite_break: false,
                queue_status: false,
                drain: false,
                purge_rx: false,
                purge_tx: false,
                driver_rs485: None,
            },
            lease: None,
        };
        let opened = OpenResult {
            session_id: id.clone(),
            session_epoch: snapshot.session_epoch,
            revision: snapshot.revision,
            reused: false,
            recent_error: None,
        };
        let mut sessions = self.sessions.lock().map_err(|_| replay_busy())?;
        if sessions.len() >= 64 {
            // Publication can hold the authorization lock. A submitting peer may
            // own its session lock while waiting to commit under authorization.
            sessions.retain(|_, session| match session.try_lock() {
                Ok(session) => session.slot.is_some(),
                Err(std::sync::TryLockError::WouldBlock) => true,
                Err(std::sync::TryLockError::Poisoned(_)) => false,
            });
        }
        sessions.insert(
            id,
            Arc::new(Mutex::new(ReplaySession {
                source,
                peer_owner: owner,
                lan_reader,
                snapshot,
                reader,
                peer,
                slot: Some(slot),
            })),
        );
        Ok(opened)
    }

    fn target(&self, id: &Id, epoch: U64) -> HostResult<Target> {
        Ok(Target {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("session")?,
            id: id.clone(),
            session_id: Some(id.clone()),
            session_epoch: Some(epoch),
        })
    }
    fn find(&self, target: &Target) -> HostResult<Arc<Mutex<ReplaySession>>> {
        target.validate()?;
        if target.host_id != self.identity.host_id || target.kind.as_str() != "session" {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid replay session target",
            ));
        }
        self.sessions
            .lock()
            .map_err(|_| replay_busy())?
            .get(&target.id)
            .cloned()
            .ok_or_else(|| HostError::new("NOT_FOUND", "Replay session was not found"))
    }
    fn require_session_scope(
        session: &ReplaySession,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        if target.session_epoch != Some(session.snapshot.session_epoch) {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "Replay session epoch differs",
            ));
        }
        if session
            .peer_owner
            .as_ref()
            .or(session.lan_reader.as_ref())
            .is_some_and(|(id, client)| id != actor.id() || client != actor.client_id())
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "The replay session belongs to another actor",
            ));
        }
        Ok(())
    }
    fn authorize(
        &self,
        session: &ReplaySession,
        target: &Target,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Target> {
        Self::require_session_scope(session, target, actor)?;
        self.files
            .authorization_target(&session.source, actor, permission)
    }
    pub fn authorization_target(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Target> {
        let session = self.find(target)?;
        let session = session.lock().map_err(|_| replay_busy())?;
        self.authorize(&session, target, actor, permission)
    }
    pub(crate) fn authorization_source(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<(Target, ObjectRef)> {
        let session = self.find(target)?;
        let session = session.lock().map_err(|_| replay_busy())?;
        let authority = self.authorize(&session, target, actor, "content.read")?;
        Ok((authority, session.source.clone()))
    }
    pub(crate) fn peer_authorization_target(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<Target> {
        let session = self.find(target)?;
        let session = session.lock().map_err(|_| replay_busy())?;
        let authority = self.authorize(&session, target, actor, "content.read")?;
        if session.peer_owner.is_none() {
            return Err(peer_mode_required());
        }
        Ok(authority)
    }

    pub(crate) async fn peer_state(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<ReplayPeerState> {
        let service = self.clone();
        let target = target.clone();
        let actor = actor.clone();
        super::blocking(move || {
            let session = service.find(&target)?;
            let session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "content.read")?;
            let peer = session.peer.as_ref().ok_or_else(|| {
                if session.peer_owner.is_some() {
                    replay_closed()
                } else {
                    peer_mode_required()
                }
            })?;
            service.files.resolve_replay_source(
                &session.source,
                &actor,
                REPLAY_PEER_SOURCE_BYTES,
            )?;
            Ok(ReplayPeerState {
                session_id: session.snapshot.session_id.clone(),
                session_epoch: session.snapshot.session_epoch,
                progress: peer.progress.clone(),
                responses: peer.responses.clone(),
            })
        })
        .await
    }

    pub(crate) async fn submit_peer(
        &self,
        target: &Target,
        revision: U64,
        params: ReplayPeerSubmitParams,
        actor: &AuthenticatedActor,
        auth: &crate::auth::AuthService,
        check_cancelled: impl FnOnce() -> HostResult<()> + Send + 'static,
    ) -> HostResult<ReplayPeerProgress> {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        let bytes = STANDARD
            .decode(params.bytes_base64.as_str())
            .map_err(|_| super::invalid())?;
        if bytes.is_empty() || bytes.len() > TX_MAX_BYTES {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid recorded peer input length",
            ));
        }
        let service = self.clone();
        let actor = actor.clone();
        let auth = auth.clone();
        let target = target.clone();
        super::blocking(move || {
            let stamp = auth.capture_grants(&actor)?;
            let session = service.find(&target)?;
            let mut session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "content.read")?;
            service.files.resolve_replay_source(
                &session.source,
                &actor,
                REPLAY_PEER_SOURCE_BYTES,
            )?;
            if session.snapshot.revision != revision {
                return Err(HostError::new(
                    "REVISION_CONFLICT",
                    "Recorded peer state changed",
                ));
            }
            let next = revision.checked_next()?;
            let apply = || {
                check_cancelled()?;
                let peer = session.peer.as_mut().ok_or_else(replay_closed)?;
                let matched = peer.matcher.submit(&bytes)?;
                let progress = ReplayPeerProgress {
                    revision: next,
                    completed_turns: (matched.completed_turns as u64).into(),
                    remaining_request_bytes: (matched.remaining_request_bytes as u64).into(),
                    response_start: (peer.responses.len() as u64).into(),
                    response_count: (matched.responses.len() as u64).into(),
                    at_end: matched.at_end,
                };
                peer.responses.extend_from_slice(matched.responses);
                peer.progress = progress.clone();
                session.snapshot.revision = next;
                Ok(progress)
            };
            match stamp {
                Some(stamp) => auth.commit_grant_stamp(&stamp, apply),
                None => apply(),
            }
        })
        .await
    }

    pub async fn read(
        &self,
        params: ReplayReadParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ReplayReadResult> {
        let service = self.clone();
        let actor = actor.clone();
        super::blocking(move || {
            let target = service.target(&params.session_id, params.session_epoch)?;
            let session = service.find(&target)?;
            let mut session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "content.read")?;
            let source = session.source.clone();
            let reader = session.reader.as_mut().ok_or_else(replay_closed)?;
            let max_records =
                usize::try_from(params.max_records.get()).map_err(|_| super::invalid())?;
            let max_bytes =
                usize::try_from(params.max_bytes.get()).map_err(|_| super::invalid())?;
            let single_step = params.single_step.unwrap_or_default();
            let inspect = params.inspect_playback.unwrap_or_default();
            let report_playback = params.report_playback.unwrap_or_default();
            let publish = |ordinal, json: &[u8], budget| {
                service
                    .files
                    .publish_record(&source, &actor, ordinal, json, budget)
            };
            if let Some(range) = params.archive {
                if single_step || inspect || report_playback {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Replay archive paging cannot be combined with playback",
                    ));
                }
                return reader.read_archive(range, max_records, max_bytes, publish);
            }
            let mode = match (single_step, inspect) {
                (false, false) => ReplayReadMode::Batch,
                (true, false) => ReplayReadMode::Step,
                (false, true) => ReplayReadMode::Inspect,
                (true, true) => {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Replay inspection cannot be combined with a step",
                    ));
                }
            };
            reader.read_with_references(
                max_records,
                max_bytes,
                service.clock.mono_ns(),
                mode,
                report_playback,
                publish,
            )
        })
        .await
    }
    pub async fn control(
        &self,
        params: ReplayControlParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ReplayReadResult> {
        let service = self.clone();
        let actor = actor.clone();
        super::blocking(move || {
            let target = service.target(&params.session_id, params.session_epoch)?;
            let session = service.find(&target)?;
            let mut session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "content.read")?;
            let revision = session.snapshot.revision.checked_next()?;
            let reader = session.reader.as_mut().ok_or_else(replay_closed)?;
            let now = service.clock.mono_ns();
            if let Some(playback) = params.playback {
                if params.seek_record.is_some() {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Replay playback controls cannot be combined with a seek",
                    ));
                }
                match playback {
                    ReplayPlaybackControl::SetRate { rate } => reader.set_rate(rate, now)?,
                    ReplayPlaybackControl::SetBreakpoint { record } => {
                        reader.set_breakpoint(record)?
                    }
                }
            } else {
                if let Some(ordinal) = params.seek_record {
                    reader.seek(ordinal, now)?;
                }
                reader.pause_at(params.paused, now);
            }
            // 旧客户端可能通过 operation.get 读取这条持久回执。
            let position = reader.reply(reader.playback, vec![], false);
            session.snapshot.revision = revision;
            Ok(position)
        })
        .await
    }
    pub async fn snapshot(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<SessionSnapshot> {
        let service = self.clone();
        let actor = actor.clone();
        let target = target.clone();
        super::blocking(move || {
            let session = service.find(&target)?;
            let session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "metadata.read")?;
            Ok(session.snapshot.clone())
        })
        .await
    }
    fn require_peer_owner(
        session: &ReplaySession,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        Self::require_session_scope(session, target, actor)?;
        if session.peer_owner.is_none() {
            return Err(peer_mode_required());
        }
        Ok(())
    }
    pub(crate) fn authorize_peer_close(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        let session = self.find(target)?;
        let session = session.lock().map_err(|_| replay_busy())?;
        Self::require_peer_owner(&session, target, actor)
    }
    pub(crate) async fn close_peer(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
        check_cancelled: impl FnOnce() -> HostResult<()> + Send + 'static,
    ) -> HostResult<ReplayPeerClosed> {
        let service = self.clone();
        let target = target.clone();
        let actor = actor.clone();
        super::blocking(move || {
            let session = service.find(&target)?;
            let mut session = session.lock().map_err(|_| replay_busy())?;
            Self::require_peer_owner(&session, &target, &actor)?;
            check_cancelled()?;
            service.release_session(&target.id, &mut session)?;
            Ok(ReplayPeerClosed {
                session_id: session.snapshot.session_id.clone(),
                session_epoch: session.snapshot.session_epoch,
                revision: session.snapshot.revision,
            })
        })
        .await
    }
    pub async fn close(
        &self,
        target: &Target,
        actor: &AuthenticatedActor,
    ) -> HostResult<SessionSnapshot> {
        let service = self.clone();
        let actor = actor.clone();
        let target = target.clone();
        super::blocking(move || {
            let session = service.find(&target)?;
            let mut session = session.lock().map_err(|_| replay_busy())?;
            service.authorize(&session, &target, &actor, "content.read")?;
            service.release_session(&target.id, &mut session)?;
            Ok(session.snapshot.clone())
        })
        .await
    }
    fn release_session(&self, id: &Id, session: &mut ReplaySession) -> HostResult<()> {
        if session.slot.is_some() {
            let revision = session.snapshot.revision.checked_next()?;
            self.searches.release_session(id)?;
            session.reader.take();
            session.peer.take();
            session.snapshot.state = SessionState::Closed;
            session.snapshot.tx_gate = TxGate::Closing;
            session.snapshot.revision = revision;
            session.slot.take();
        }
        Ok(())
    }
    pub fn shutdown(&self) -> HostResult<()> {
        let sessions = self.sessions.lock().map_err(|_| replay_busy())?.clone();
        for (id, session) in sessions {
            let mut session = session.lock().map_err(|_| replay_busy())?;
            session.reader.take();
            session.peer.take();
            self.searches.release_session(&id)?;
            session.slot.take();
            session.snapshot.state = SessionState::Closed;
            session.snapshot.tx_gate = TxGate::Closing;
        }
        Ok(())
    }
}
/// 预览和实际接纳均重建同一发送计划。
pub(crate) fn transmit_preview(
    files: &FileService,
    actor: &AuthenticatedActor,
    target: &Target,
    snapshot: &SessionSnapshot,
    selection: &ReplayTransmitSelection,
) -> HostResult<ReplayTransmitPreview> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use sha2::{Digest as _, Sha256};

    if selection.direction != Direction::Tx
        || selection.capture_ref.revision.is_none()
        || selection.bytes_per_second.get() == 0
        || selection.bytes_per_second.get() > 16 * 1024 * 1024
        || target.kind.as_str() != "session"
        || target.session_id.as_ref() != Some(&snapshot.session_id)
        || target.session_epoch != Some(snapshot.session_epoch)
    {
        return Err(super::invalid());
    }
    if snapshot.state != SessionState::Open
        || snapshot.read_only
        || snapshot.tx_gate != TxGate::Ready
    {
        return Err(HostError::new(
            "WRITE_UNAVAILABLE",
            "Choose an open writable target session",
        ));
    }
    if snapshot.capabilities.semantics != TransportSemantics::Stream {
        return Err(HostError::new(
            "UNSUPPORTED_CAPABILITY",
            "Recorded TX requires a stream target",
        ));
    }
    let source = || {
        files
            .resolve_replay_source(&selection.capture_ref, actor, REPLAY_PEER_SOURCE_BYTES)
            .map_err(transmit_source_error)
    };
    let guard = source()?;
    let reader = ReplayReader::open_with_budget(
        guard.checked_path(),
        ReplayMode::Fastest,
        Some(REPLAY_PEER_SOURCE_BYTES),
    )
    .map_err(transmit_source_error)?;
    reader.archive.ensure_directory()?;
    let plan = super::replay_transmit::accepted_bytes(
        (0..reader.archive.index.records.len()).map(|index| {
            reader
                .archive
                .read_verified_record(index)
                .map(|(record, _, _)| record)
        }),
        selection.source_range.as_ref(),
    )?;
    reader.archive.ensure_directory()?;
    source()?;

    let bytes_base64 = Bytes::try_from(STANDARD.encode(plan.bytes))?;
    let digest_input = serde_json::to_vec(&(
        actor.id(),
        actor.client_id(),
        selection,
        target,
        snapshot.revision,
        &snapshot.configuration,
        &bytes_base64,
        &plan.spans,
    ))
    .map_err(|_| super::invalid())?;
    let preview_digest = Digest::try_from(format!("{:x}", Sha256::digest(digest_input)).as_str())?;
    Ok(ReplayTransmitPreview {
        capture_ref: selection.capture_ref.clone(),
        target: target.clone(),
        target_revision: snapshot.revision,
        configuration: snapshot.configuration.clone(),
        direction: selection.direction,
        bytes_per_second: selection.bytes_per_second,
        bytes_base64,
        spans: plan.spans,
        preview_digest,
    })
}

fn transmit_source_error(error: HostError) -> HostError {
    match error.code.as_str() {
        "REPLAY_PEER_LIMIT" => HostError::new(
            "REPLAY_TRANSMIT_LIMIT",
            "Recorded TX source exceeds the verification budget",
        ),
        "REPLAY_PEER_INELIGIBLE" => HostError::new(
            "CAPTURE_INCOMPLETE",
            "Recorded TX requires a sealed recording",
        ),
        _ => error,
    }
}

fn peer_mode_required() -> HostError {
    HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "This operation requires an interactive recorded peer",
    )
}
fn replay_busy() -> HostError {
    HostError::new("HOST_BUSY", "Replay state is unavailable")
}
fn replay_closed() -> HostError {
    HostError::new("BACKEND_DISCONNECTED", "Replay session is closed")
}
