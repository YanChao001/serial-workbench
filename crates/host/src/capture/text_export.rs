use super::{format::*, plain_text_log::PlainLog, verify::open_export_source};
use crate::files::references::{PathGuard, PendingFile};
use base64::Engine as _;
use serial_workbench_core::*;
use std::{
    io::{BufWriter, Write},
    path::Path,
};

#[cfg(test)]
#[path = "text_export_tests.rs"]
mod final_fix_tests;
/// 文本按独立源与方向增量解码；sourceSpans 保留跨记录字符的原始定位。
pub fn export_text(source: &Path, target: &Path) -> HostResult<()> {
    export_text_observed(source, target, TextExportFormat::Jsonl, |_| {})
}
/// Trusted Host test seam; not available through request parameters.
fn export_text_observed(
    source: &Path,
    target: &Path,
    format: TextExportFormat,
    observe: impl FnMut(super::verify::CopyPhase),
) -> HostResult<()> {
    export_bound(
        source,
        &PathGuard::new(target)?,
        format,
        PlainTextExportOptions::default(),
        observe,
        |temporary, destination| {
            temporary.rename_to(destination, false)?;
            destination.sync_parent()
        },
    )
}
pub(crate) fn export_at<T>(
    source: &Path,
    target: &PathGuard,
    format: TextExportFormat,
    text_options: PlainTextExportOptions,
    publish: impl FnOnce(&PathGuard, &PathGuard) -> HostResult<T>,
) -> HostResult<T> {
    export_bound(source, target, format, text_options, |_| {}, publish)
}
fn export_bound<T>(
    source: &Path,
    destination: &PathGuard,
    format: TextExportFormat,
    text_options: PlainTextExportOptions,
    mut observe: impl FnMut(super::verify::CopyPhase),
    publish: impl FnOnce(&PathGuard, &PathGuard) -> HostResult<T>,
) -> HostResult<T> {
    let mut scan = open_export_source(source, destination)?;
    let mut pending = PendingFile::new(destination, "text")?;
    let mut buffered = BufWriter::new(pending.file());
    let output = &mut buffered;
    let mut plain = if format == TextExportFormat::Text {
        Some(PlainLog::start(
            output,
            text_options,
            &scan.report.source_fingerprint,
            &scan.manifest.streams,
        )?)
    } else {
        None
    };
    if format == TextExportFormat::Csv {
        let mut header = CSV_COLUMNS
            .iter()
            .map(|(heading, _, _)| *heading)
            .collect::<Vec<_>>()
            .join(",");
        header.push_str("\r\n");
        output.write_all(header.as_bytes()).map_err(io_error)?;
    }
    let mut decoders: Vec<(SourceIdentity, Direction, TextDecoder)> = Vec::new();
    for position in 0..scan.index.records.len() {
        observe(super::verify::CopyPhase::BeforeRecord);
        let (record, recorder_mono_ns, _) = scan.read_verified_stored(position)?;
        let recorder_mono_ns = recorder_mono_ns.map(U64::from);
        observe(super::verify::CopyPhase::AfterRecord);
        if let Some(log) = &mut plain {
            log.push(output, &record)?;
            continue;
        }
        let location = &scan.index.records[position];
        let source = SourceIdentity::entry(&record.entry);
        let mut row = serde_json::json!({
            "recordOrdinal": record.record_ordinal,
            "volume": location.volume,
            "recordOffset": location.offset,
            "recordLength": location.length,
            "hostId": source.host_id,
            "instanceEpoch": source.instance_epoch,
            "sessionId": source.session_id,
            "sessionEpoch": source.session_epoch,
        });
        if let Some(device) = source.device_id(&scan.manifest.streams) {
            row["deviceId"] = serde_json::json!(device);
        }
        if let Some(time) = recorder_mono_ns {
            row["recorderMonoNs"] = serde_json::json!(time);
        }
        let boundary = match &record.entry {
            CaptureEntry::ReaderGap(_) => Some(None),
            CaptureEntry::Event(event) => match &event.payload {
                RawPayload::Gap(gap) => Some(gap.direction),
                RawPayload::ConfigurationBoundary(_) => Some(None),
                RawPayload::Lifecycle(state) if matches!(state.get("state"), Some(JsonValue::String(state)) if state == "closed" || state == "disconnected") => {
                    Some(None)
                }
                _ => None,
            },
            _ => None,
        };
        if let Some(direction) = boundary {
            for (key, stream_direction, decoder) in &mut decoders {
                if *key == source
                    && direction.is_none_or(|direction| direction == *stream_direction)
                    && let Some(tail) = decoder.flush()
                {
                    write_row(output, format, &tail)?;
                }
            }
        }
        match &record.entry {
            CaptureEntry::Event(event) => {
                row["timestamp"] = serde_json::json!(event.time.received_wall_time);
                row["eventSeq"] = serde_json::json!(event.event_seq);
                row["configurationRevision"] = serde_json::json!(event.configuration_revision);
                row["eventTime"] = serde_json::json!(event.time);
                let payload = match &event.payload {
                    RawPayload::Rx(rx) => {
                        Some((Direction::Rx, &rx.bytes_base64, rx.byte_start, rx.byte_end))
                    }
                    RawPayload::TxIntent(tx) => {
                        Some((Direction::Tx, &tx.bytes_base64, tx.byte_start, tx.byte_end))
                    }
                    _ => None,
                };
                if let Some((direction, bytes, start, end)) = payload {
                    let bytes = base64::engine::general_purpose::STANDARD
                        .decode(bytes.as_str())
                        .map_err(|_| corrupt())?;
                    if end.get().checked_sub(start.get()) != Some(bytes.len() as u64) {
                        return Err(corrupt());
                    }
                    let index = decoders
                        .iter()
                        .position(|(key, stream_direction, _)| {
                            *key == source && *stream_direction == direction
                        })
                        .unwrap_or_else(|| {
                            decoders.push((source, direction, TextDecoder::default()));
                            decoders.len() - 1
                        });
                    let decoder = &mut decoders[index].2;
                    if (decoder.byte_end.is_some_and(|previous| previous != start)
                        || decoder
                            .configuration_revision
                            .is_some_and(|revision| revision != event.configuration_revision))
                        && let Some(tail) = decoder.flush()
                    {
                        write_row(output, format, &tail)?;
                    }
                    let span = TextSpan {
                        record_ordinal: record.record_ordinal,
                        volume: location.volume,
                        record_offset: location.offset,
                        record_length: location.length,
                        timestamp: event.time.received_wall_time.clone(),
                        event_seq: event.event_seq,
                        configuration_revision: event.configuration_revision,
                        event_time: event.time.clone(),
                        recorder_mono_ns,
                        byte_start: start,
                        byte_end: end,
                    };
                    add_byte_range(&mut row, direction, start, end);
                    row = decoder.push(row, bytes, span);
                } else {
                    match &event.payload {
                        RawPayload::Tx(receipt) => add_byte_range(
                            &mut row,
                            Direction::Tx,
                            receipt.byte_start,
                            receipt.byte_end,
                        ),
                        RawPayload::Gap(gap) => {
                            if let Some(range) = &gap.missing_byte_range {
                                add_byte_range(&mut row, range.direction, range.start, range.end);
                            } else if let Some(direction) = gap.direction {
                                row["direction"] = serde_json::json!(direction);
                            }
                        }
                        _ => {}
                    }
                    row["entry"] = serde_json::to_value(&record.entry).map_err(|_| corrupt())?;
                }
            }
            CaptureEntry::Redacted(redacted) => {
                row["timestamp"] =
                    serde_json::to_value(&redacted.timestamp).map_err(|_| corrupt())?;
                if let Some(range) = &redacted.byte_range {
                    add_byte_range(&mut row, range.direction, range.start, range.end);
                }
                if let CaptureRedactedResult::Text { text, .. } = &redacted.result {
                    row["text"] = serde_json::to_value(text).map_err(|_| corrupt())?;
                }
                row["entry"] = serde_json::to_value(&record.entry).map_err(|_| corrupt())?;
            }
            CaptureEntry::TxSettlement(settlement) => {
                let receipt = &settlement.receipt;
                add_byte_range(
                    &mut row,
                    Direction::Tx,
                    receipt.byte_start,
                    receipt.byte_end,
                );
                row["entry"] = serde_json::to_value(&record.entry).map_err(|_| corrupt())?;
            }
            CaptureEntry::ReaderGap(_) => {
                row["entry"] = serde_json::to_value(&record.entry).map_err(|_| corrupt())?;
            }
        };
        write_row(output, format, &row)?;
    }
    for (_, _, decoder) in &mut decoders {
        if let Some(tail) = decoder.flush() {
            write_row(output, format, &tail)?;
        }
    }
    if let Some(log) = plain {
        log.finish(output)?;
    }
    output.flush().map_err(io_error)?;
    drop(buffered);
    pending.publish(destination, |temporary, destination| {
        if fingerprint(source)? != scan.report.source_fingerprint {
            return Err(changed());
        }
        publish(temporary, destination)
    })
}

fn add_byte_range(row: &mut serde_json::Value, direction: Direction, start: U64, end: U64) {
    row["direction"] = serde_json::json!(direction);
    row["byteStart"] = serde_json::json!(start);
    row["byteEnd"] = serde_json::json!(end);
}

// 结构字段与外部来源文字使用 JSON，避免表格将设备内容解释为公式。
const CSV_COLUMNS: &[(&str, &str, bool)] = &[
    ("recordOrdinal", "recordOrdinal", false),
    ("volume", "volume", false),
    ("recordOffset", "recordOffset", false),
    ("recordLength", "recordLength", false),
    ("timestamp", "timestamp", false),
    ("hostIdJson", "hostId", true),
    ("instanceEpoch", "instanceEpoch", false),
    ("sessionIdJson", "sessionId", true),
    ("sessionEpoch", "sessionEpoch", false),
    ("direction", "direction", false),
    ("byteStart", "byteStart", false),
    ("byteEnd", "byteEnd", false),
    ("textJson", "text", true),
    ("hadReplacement", "hadReplacement", false),
    ("sourceSpansJson", "sourceSpans", true),
    ("entryJson", "entry", true),
    ("deviceIdJson", "deviceId", true),
    ("eventSeq", "eventSeq", false),
    ("configurationRevision", "configurationRevision", false),
    ("eventTimeJson", "eventTime", true),
    ("recorderMonoNs", "recorderMonoNs", false),
];

fn write_row(
    output: &mut impl Write,
    format: TextExportFormat,
    row: &serde_json::Value,
) -> HostResult<()> {
    match format {
        TextExportFormat::Text => unreachable!("Plain logs are written from original records"),
        TextExportFormat::Jsonl => {
            serde_json::to_writer(&mut *output, row).map_err(|_| corrupt())?;
            output.write_all(b"\n").map_err(io_error)
        }
        TextExportFormat::Csv => {
            let mut line = String::new();
            for (index, (_, key, as_json)) in CSV_COLUMNS.iter().enumerate() {
                if index != 0 {
                    line.push(',');
                }
                if let Some(value) = row.get(*key) {
                    let cell = match value {
                        serde_json::Value::String(text) if !*as_json => {
                            std::borrow::Cow::Borrowed(text.as_str())
                        }
                        _ => std::borrow::Cow::Owned(value.to_string()),
                    };
                    line.push('"');
                    for (part, content) in cell.split('"').enumerate() {
                        if part != 0 {
                            line.push_str("\"\"");
                        }
                        line.push_str(content);
                    }
                    line.push('"');
                }
            }
            line.push_str("\r\n");
            output.write_all(line.as_bytes()).map_err(io_error)
        }
    }
}
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TextSpan {
    record_ordinal: U64,
    volume: U64,
    record_offset: U64,
    record_length: U64,
    timestamp: Timestamp,
    event_seq: U64,
    configuration_revision: U64,
    event_time: EventTime,
    #[serde(skip_serializing_if = "Option::is_none")]
    recorder_mono_ns: Option<U64>,
    byte_start: U64,
    byte_end: U64,
}
#[derive(Default)]
struct TextDecoder {
    // 每个源/方向最多暂存一个未完成码点（3 字节）及其位置。
    pending: Vec<u8>,
    spans: Vec<TextSpan>,
    row: Option<serde_json::Value>,
    byte_end: Option<U64>,
    configuration_revision: Option<U64>,
}
impl TextDecoder {
    fn push(
        &mut self,
        row: serde_json::Value,
        bytes: Vec<u8>,
        span: TextSpan,
    ) -> serde_json::Value {
        let mut input = std::mem::take(&mut self.pending);
        input.extend_from_slice(&bytes);
        self.byte_end = Some(span.byte_end);
        self.configuration_revision = Some(span.configuration_revision);
        self.spans.push(span);
        let mut consumed = 0;
        let mut text = String::new();
        let mut replaced = false;
        while consumed < input.len() {
            match std::str::from_utf8(&input[consumed..]) {
                Ok(valid) => {
                    text.push_str(valid);
                    consumed = input.len();
                }
                Err(error) => {
                    let end = consumed + error.valid_up_to();
                    text.push_str(
                        std::str::from_utf8(&input[consumed..end]).expect("validated UTF-8 prefix"),
                    );
                    consumed = end;
                    if let Some(length) = error.error_len() {
                        text.push('\u{fffd}');
                        replaced = true;
                        consumed += length;
                    } else {
                        break;
                    }
                }
            }
        }
        self.pending.extend_from_slice(&input[consumed..]);
        let mut remaining = consumed as u64;
        let mut output_spans = Vec::new();
        for mut span in std::mem::take(&mut self.spans) {
            let used = remaining.min(span.byte_end.get() - span.byte_start.get());
            if used > 0 {
                let mut used_span = span.clone();
                used_span.byte_end = (span.byte_start.get() + used).into();
                span.byte_start = used_span.byte_end;
                output_spans.push(used_span);
                remaining -= used;
            }
            if span.byte_start < span.byte_end {
                self.spans.push(span);
            }
        }
        self.row = Some(row.clone());
        text_row(row, text, replaced, output_spans)
    }
    fn flush(&mut self) -> Option<serde_json::Value> {
        self.byte_end = None;
        self.configuration_revision = None;
        if self.pending.is_empty() {
            return None;
        }
        let text = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        Some(text_row(
            self.row.take().expect("pending text source"),
            text,
            true,
            std::mem::take(&mut self.spans),
        ))
    }
}
fn text_row(
    mut row: serde_json::Value,
    text: String,
    replaced: bool,
    spans: Vec<TextSpan>,
) -> serde_json::Value {
    if let (Some(first), Some(last)) = (spans.first(), spans.last()) {
        row["byteStart"] = serde_json::json!(first.byte_start);
        row["byteEnd"] = serde_json::json!(last.byte_end);
    }
    row["text"] = text.into();
    row["hadReplacement"] = replaced.into();
    row["sourceSpans"] = serde_json::json!(spans);
    row
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::{
        verify::{CopyPhase, verify_directory},
        writer::{CaptureLimits, CaptureWriter},
    };
    #[test]
    fn copied_record_must_match_verified_snapshot_despite_source_restore() {
        let d = tempfile::tempdir().unwrap();
        let source = d.path().canonicalize().unwrap().join("source");
        let target = d.path().canonicalize().unwrap().join("target");
        let source_meta = CaptureSource {
            device_id: None,
            host_id: Id::try_from("h").unwrap(),
            instance_epoch: 1.into(),
            session_id: Id::try_from("s").unwrap(),
            session_epoch: 1.into(),
            configuration_digest: Digest::try_from(
                "0000000000000000000000000000000000000000000000000000000000000000",
            )
            .unwrap(),
            configuration: SerialConfiguration::default(),
            time_precision: TimePrecision {
                source: TimeSource::HostRead,
                resolution_ns: 1.into(),
                sync_method: "none".into(),
                offset_estimate_ns: None,
                offset_error_ns: None,
                rtt_ns: None,
            },
        };
        let event = CaptureEntry::Event(Box::new(serde_json::from_value(serde_json::json!({
            "hostId":"h","instanceEpoch":"1","sessionId":"s","sessionEpoch":"1","eventSeq":"1",
            "configurationRevision":"1","time":{"clockId":"c","sourceMonoNs":"1","receivedWallTime":"2026-11-07T00:00:00Z",
            "precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},
            "kind":"rx","payload":{"bytesBase64":"AQID","byteStart":"0","byteEnd":"3"}
        })).unwrap()));
        let mut writer =
            CaptureWriter::create(&source, vec![source_meta], CaptureLimits::default()).unwrap();
        writer.push(event, 0).unwrap();
        writer.finish().unwrap();
        let scan = verify_directory(&source).unwrap();
        let volume = source.join(volume_name(1));
        let original = std::fs::read(&volume).unwrap();
        let altered = replace_fixture_rx(&original);
        let observe = |phase| match phase {
            CopyPhase::BeforeRecord => {
                std::fs::write(&volume, &altered).unwrap();
            }
            CopyPhase::AfterRecord => {
                std::fs::write(&volume, &original).unwrap();
            }
        };
        for format in [TextExportFormat::Jsonl, TextExportFormat::Csv] {
            let result = export_text_observed(&source, &target, format, observe);
            std::fs::write(&volume, &original).unwrap();
            assert_eq!(
                fingerprint(&source).unwrap(),
                scan.report.source_fingerprint
            );
            assert_eq!(result.unwrap_err().code, "SOURCE_CHANGED");
            assert!(!target.exists(), "unverified bytes must never be published");
        }
    }
}
