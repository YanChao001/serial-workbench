//! Explicit test-only writer fixtures for the independent reader and offline workbench.
//! Expected values are derived from input before any writer or parser is called.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use serial_workbench_core::*;
use serial_workbench_host::capture::{
    format::CaptureSource,
    writer::{CaptureLimits, CaptureWriter},
};
use sha2::{Digest as _, Sha256};
use std::{ffi::OsString, path::PathBuf};

type Result<T> = std::result::Result<T, String>;
fn checked<T>(value: std::result::Result<T, impl std::fmt::Debug>) -> Result<T> {
    value.map_err(|error| format!("{error:?}"))
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn id(value: &str) -> Id {
    Id::try_from(value).expect("fixed fixture identity")
}
fn source() -> Result<CaptureSource> {
    Ok(CaptureSource {
        device_id: None,
        host_id: id("fixture-host"),
        instance_epoch: U64::from(9_007_199_254_740_993),
        session_id: id("fixture-session"),
        session_epoch: 7.into(),
        configuration_digest: checked(Digest::try_from(
            digest(&checked(serde_json::to_vec(
                &SerialConfiguration::default(),
            ))?)
            .as_str(),
        ))?,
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
}
fn event(sequence: u64, kind: &str, payload: Value) -> Value {
    json!({"kind":"event","value":{"hostId":"fixture-host","instanceEpoch":"9007199254740993","sessionId":"fixture-session","sessionEpoch":"7","eventSeq":sequence.to_string(),"configurationRevision":"2","time":{"clockId":"fixture-clock","sourceMonoNs":"9007199254741001","receivedWallTime":"2026-11-08T00:00:00Z","precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},"kind":kind,"payload":payload}})
}
fn receipt(unknown: bool) -> Value {
    json!({"operationId":"fixture-owner","sessionId":"fixture-session","sessionEpoch":"7","outcome":if unknown{"unknown"}else{"partial"},"bytesBase64":if unknown{"BgcICQ=="}else{"AAECAwQF"},"byteStart":if unknown{"6"}else{"0"},"byteEnd":if unknown{"10"}else{"6"},"acceptedRanges":if unknown{json!([])}else{json!([{"start":"0","end":"2"}])},"unknownRanges":if unknown{json!([{"start":"6","end":"10"}])}else{json!([{"start":"2","end":"4"}])},"peerAcknowledged":false,"backendError":{"code":"FIXTURE_UNCERTAIN","message":"Fixed unknown evidence","retryable":false}})
}
fn input_records() -> Result<Vec<CaptureRecord>> {
    let entries = [
        event(1, "lifecycle", json!({"state":"open"})),
        event(
            2,
            "rx",
            json!({"bytesBase64":"AP8NCg==","byteStart":"0","byteEnd":"4"}),
        ),
        event(
            3,
            "tx_intent",
            json!({"operationId":"fixture-owner","bytesBase64":"AAECAwQF","byteStart":"0","byteEnd":"6"}),
        ),
        event(4, "tx", receipt(false)),
        event(
            5,
            "tx_intent",
            json!({"operationId":"fixture-owner","bytesBase64":"BgcICQ==","byteStart":"6","byteEnd":"10"}),
        ),
        json!({"kind":"tx_settlement","value":{"hostId":"fixture-host","instanceEpoch":"9007199254740993","receipt":receipt(true)}}),
        event(
            6,
            "rx",
            json!({"bytesBase64":"UkVBRFlcMA==","byteStart":"4","byteEnd":"11"}),
        ),
        event(7, "control", json!({"line":"dtr","value":true})),
    ];
    entries
        .into_iter()
        .enumerate()
        .map(|(index, entry)| {
            Ok(CaptureRecord {
                record_ordinal: ((index + 1) as u64).into(),
                entry: checked(serde_json::from_value(entry))?,
            })
        })
        .collect()
}
// Fixture-side semantic receipt hashing: recursive lexicographic object keys,
// original array order, compact JSON. This does not read container bytes.
fn canonical(value: &Value) -> Result<String> {
    match value {
        Value::Object(object) => {
            let mut keys: Vec<_> = object.keys().collect();
            keys.sort();
            let fields: Result<Vec<_>> = keys
                .into_iter()
                .map(|key| {
                    Ok(format!(
                        "{}:{}",
                        checked(serde_json::to_string(key))?,
                        canonical(&object[key])?
                    ))
                })
                .collect();
            Ok(format!("{{{}}}", fields?.join(",")))
        }
        Value::Array(values) => Ok(format!(
            "[{}]",
            values
                .iter()
                .map(canonical)
                .collect::<Result<Vec<_>>>()?
                .join(",")
        )),
        _ => checked(serde_json::to_string(value)),
    }
}
fn expected(source: &CaptureSource, records: &[CaptureRecord]) -> Result<Value> {
    let mut raw = Vec::new();
    let mut receipts = Vec::new();
    let mut record_hashes = Vec::new();
    for record in records {
        record_hashes.push(digest(&checked(serde_json::to_vec(record))?));
        let (kind, payload, receipt, identity) = match &record.entry {
            CaptureEntry::Event(event) => {
                let identity = json!({"hostId":event.host_id,"instanceEpoch":event.instance_epoch,"sessionId":event.session_id,"sessionEpoch":event.session_epoch});
                match &event.payload {
                    RawPayload::Rx(value) => (
                        "rx",
                        Some((
                            value.bytes_base64.as_str(),
                            value.byte_start,
                            value.byte_end,
                        )),
                        None,
                        identity,
                    ),
                    RawPayload::TxIntent(value) => (
                        "tx_intent",
                        Some((
                            value.bytes_base64.as_str(),
                            value.byte_start,
                            value.byte_end,
                        )),
                        None,
                        identity,
                    ),
                    RawPayload::Tx(value) => (
                        "tx",
                        Some((
                            value.bytes_base64.as_str(),
                            value.byte_start,
                            value.byte_end,
                        )),
                        Some(value.as_ref()),
                        identity,
                    ),
                    _ => ("event", None, None, identity),
                }
            }
            CaptureEntry::TxSettlement(value) => {
                let receipt = &value.receipt;
                (
                    "tx_settlement",
                    Some((
                        receipt.bytes_base64.as_str(),
                        receipt.byte_start,
                        receipt.byte_end,
                    )),
                    Some(receipt),
                    json!({"hostId":value.host_id,"instanceEpoch":value.instance_epoch,"sessionId":receipt.session_id,"sessionEpoch":receipt.session_epoch}),
                )
            }
            CaptureEntry::ReaderGap(_) => {
                return Err("Fixed input must not silently introduce a reader gap".into());
            }
            CaptureEntry::Redacted(_) => {
                return Err("The fixed raw fixture cannot contain a transformed record".into());
            }
        };
        if let Some((base64, start, end)) = payload {
            let bytes = checked(STANDARD.decode(base64))?;
            let hex = bytes
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<Vec<_>>()
                .join("");
            raw.push(json!({"recordOrdinal":record.record_ordinal,"kind":kind,"byteStart":start,"byteEnd":end,"bytesHex":hex,"sha256":digest(&bytes)}));
        }
        if let Some(receipt) = receipt {
            let value = checked(serde_json::to_value(receipt))?;
            receipts.push(json!({"recordOrdinal":record.record_ordinal,"source":identity,"receipt":value,"receiptSha256":digest(canonical(&value)?.as_bytes())}));
        }
    }
    Ok(
        json!({"fixtureVersion":"1","minimumVolumes":2,"streams":[source],"records":records,"recordJsonSha256":record_hashes,"rawPayloads":raw,"finalReceipts":receipts,
            "recordedMonoNs": (0..records.len()).map(|position| (position as u64 * 1_000_000_000).to_string()).collect::<Vec<_>>() }),
    )
}
fn write_archive(
    path: &std::path::Path,
    source: CaptureSource,
    entries: Vec<CaptureEntry>,
    limits: CaptureLimits,
) -> Result<()> {
    let mut writer = checked(CaptureWriter::create(path, vec![source], limits))?;
    for (index, entry) in entries.into_iter().enumerate() {
        checked(writer.push(entry, (index as u64 + 1) * 1_000_000_000))?;
    }
    checked(writer.finish())?;
    Ok(())
}

fn write_offline_recording(output: &std::path::Path) -> Result<()> {
    let entries = [
        event(1, "tx_intent", json!({"operationId":"fixture-owner","bytesBase64":"AQID","byteStart":"0","byteEnd":"3"})),
        event(2, "tx", json!({"operationId":"fixture-owner","sessionId":"fixture-session","sessionEpoch":"7",
            "outcome":"accepted","bytesBase64":"AQID","byteStart":"0","byteEnd":"3",
            "acceptedRanges":[{"start":"0","end":"3"}],"unknownRanges":[],"peerAcknowledged":false})),
        event(3, "rx", json!({"bytesBase64":"T0sK","byteStart":"0","byteEnd":"3"})),
    ]
    .into_iter()
    .map(|entry| checked(serde_json::from_value(entry)))
    .collect::<Result<Vec<CaptureEntry>>>()?;
    write_archive(output, source()?, entries, CaptureLimits::default())
}

fn write_readonly_replay(output: &std::path::Path) -> Result<()> {
    let source = source()?;
    let mut entries: Vec<_> = input_records()?
        .into_iter()
        .map(|record| record.entry)
        .collect();
    entries.push(CaptureEntry::ReaderGap(Box::new(ReaderGap {
        host_id: source.host_id.clone(),
        instance_epoch: source.instance_epoch,
        session_id: source.session_id.clone(),
        session_epoch: source.session_epoch,
        reason: ReaderGapReason::ReaderOverflow,
        missing_event_range: ByteRange {
            start: 8.into(),
            end: 10.into(),
        },
        missing_byte_ranges: None,
    })));
    entries.push(checked(serde_json::from_value(event(
        10,
        "rx",
        json!({"bytesBase64":"VEFJTAo=","byteStart":"11","byteEnd":"16"}),
    )))?);
    write_archive(output, source, entries, CaptureLimits::default())
}

fn write_chart_replay(output: &std::path::Path) -> Result<()> {
    let frames = [
        ([0, 3], 0, "2026-11-08T00:00:00.000000001Z"),
        ([0, 10], 33_333_333, "2026-11-08T00:00:00.033333334Z"),
        ([0, 255], 900_000_007, "2026-11-08T00:00:00.900000008Z"),
    ];
    let entries = frames
        .into_iter()
        .enumerate()
        .map(|(index, (bytes, elapsed, wall))| {
            let offset = 2 * index;
            let mut entry = event(
                (index + 1) as u64,
                "rx",
                json!({
                    "bytesBase64": STANDARD.encode(bytes),
                    "byteStart": offset.to_string(),
                    "byteEnd": (offset + bytes.len()).to_string(),
                }),
            );
            entry["value"]["time"]["sourceMonoNs"] =
                json!((9_007_199_254_741_001_u64 + elapsed).to_string());
            entry["value"]["time"]["receivedWallTime"] = json!(wall);
            checked(serde_json::from_value(entry))
        })
        .collect::<Result<Vec<CaptureEntry>>>()?;
    write_archive(output, source()?, entries, CaptureLimits::default())
}

fn run() -> Result<()> {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    if args.len() != 2
        || ![
            "--output",
            "--offline-fixture",
            "--readonly-replay",
            "--chart-replay",
        ]
        .iter()
        .any(|mode| args[0] == *mode)
    {
        return Err(
            "Usage: capture_fixture (--output | --offline-fixture | --readonly-replay | --chart-replay) <new-absolute-directory>".into(),
        );
    }
    let output = PathBuf::from(&args[1]);
    if !output.is_absolute() || output.exists() {
        return Err("Fixture output must be a new absolute directory".into());
    }
    if args[0] == "--offline-fixture" {
        return write_offline_recording(&output);
    }
    if args[0] == "--readonly-replay" {
        return write_readonly_replay(&output);
    }
    if args[0] == "--chart-replay" {
        return write_chart_replay(&output);
    }
    let source = source()?;
    let records = input_records()?;
    // The complete oracle exists before the writer is constructed. Never derive
    // it from Rust verify/replay or from an emitted manifest/index/volume.
    let expected = expected(&source, &records)?;
    checked(std::fs::create_dir(&output))?;
    checked(std::fs::write(
        output.join("expected.json"),
        checked(serde_json::to_vec_pretty(&expected))?,
    ))?;
    write_archive(
        &output.join("capture"),
        source,
        records.into_iter().map(|record| record.entry).collect(),
        CaptureLimits {
            volume_bytes: 2048,
            ..CaptureLimits::default()
        },
    )?;
    println!(
        "Wrote fixed capture fixture with 8 input records; independent Node validation is still required"
    );
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("capture fixture failed: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn input_oracle_preserves_all_events_binary_bytes_and_both_owner_blocks() {
        let input = input_records().unwrap();
        let expected = expected(&source().unwrap(), &input).unwrap();
        assert_eq!(input.len(), 8);
        assert_eq!(expected["rawPayloads"].as_array().unwrap().len(), 6);
        assert_eq!(expected["finalReceipts"].as_array().unwrap().len(), 2);
        assert_eq!(
            expected["finalReceipts"][0]["receipt"]["outcome"],
            "partial"
        );
        assert_eq!(
            expected["finalReceipts"][1]["receipt"]["outcome"],
            "unknown"
        );
        assert_eq!(expected["rawPayloads"][0]["bytesHex"], "00ff0d0a");
        assert_eq!(
            expected["finalReceipts"][0]["source"]["instanceEpoch"],
            "9007199254740993"
        );
    }

    #[test]
    fn readonly_fixture_replays_settlement_gap_and_trailing_bytes() {
        use serial_workbench_host::capture::replay::ReplayReader;

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().canonicalize().unwrap().join("replay");
        write_readonly_replay(&path).unwrap();
        let mut reader = ReplayReader::open(&path, ReplayMode::Fastest).unwrap();
        let page = reader.read(20, 0).unwrap();
        assert!(page.at_end);
        assert_eq!(page.next_record, 11.into());
        let record = |index: usize| {
            let ReplayRecord::Inline { record, .. } = &page.records[index] else {
                panic!("the fixture should use inline records");
            };
            assert_eq!(record.record_ordinal, ((index + 1) as u64).into());
            &record.entry
        };
        assert!(matches!(
            record(5),
            CaptureEntry::TxSettlement(value) if value.receipt.outcome == TxOutcome::Unknown
        ));
        assert!(matches!(
            record(8),
            CaptureEntry::ReaderGap(value)
                if value.reason == ReaderGapReason::ReaderOverflow
                    && value.missing_event_range.start == 8.into()
                    && value.missing_event_range.end == 10.into()
        ));
        assert!(matches!(
            record(9),
            CaptureEntry::Event(value)
                if matches!(&value.payload, RawPayload::Rx(payload)
                    if payload.bytes_base64.as_str() == "VEFJTAo=")
        ));
    }
}
