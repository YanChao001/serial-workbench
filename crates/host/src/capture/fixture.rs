//! A portable, bounded recording and its independent assertions.
use super::{RecordedPeer, ReplayReader};
use crate::capture::recorded_peer::{MAX_BYTES, MAX_RECORDS, PeerSubmitError};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serial_workbench_core::{
    Bytes, CaptureRecord, Digest, HostError, HostResult, ReplayMode, ReplayPeerResponse, U64,
};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::{Read, Write},
    path::Path,
};

#[path = "fixture_protocol.rs"]
mod protocol;

const VERSION: u8 = 1;
const RAW_ENGINE_VERSION: u8 = 1;
const MAX_DOCUMENT_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CHUNK_BYTES: usize = 32;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Fixture {
    schema_version: u8,
    engine_version: u8,
    source_sha256: Digest,
    records: Vec<CaptureRecord>,
    definition: Definition,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parser_pins: Option<protocol::ParserPins>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Definition {
    schema_version: u8,
    virtual_port: VirtualPort,
    clock: FixedClock,
    seed: U64,
    preamble_base64: Vec<Bytes>,
    turns: Vec<Turn>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    protocol: Option<protocol::Definition>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum VirtualPort {
    Recorded,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FixedClock {
    start_ns: U64,
    tick_ns: U64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Turn {
    request_base64: Bytes,
    responses_base64: Vec<Bytes>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Exported<'a> {
    schema_version: u8,
    engine_version: u8,
    source_sha256: &'a Digest,
    record_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    parser_pins: Option<&'a protocol::ParserPins>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report<'a> {
    schema_version: u8,
    engine_version: u8,
    source_sha256: &'a Digest,
    seed: U64,
    completed_turns: usize,
    compared_response_records: usize,
    virtual_time_ns: U64,
    #[serde(skip)]
    received: Option<Vec<(U64, U64)>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parser_pins: Option<&'a protocol::ParserPins>,
    #[serde(skip_serializing_if = "Option::is_none")]
    compared_frames: Option<usize>,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    failure: Option<Failure>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Failure {
    code: &'static str,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    record_ordinal: Option<U64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_byte_offset: Option<usize>,
}

/// The executable invokes this before any profile, IPC or device initialization.
pub fn main(args: &[OsString]) -> u8 {
    match run_stdio(args) {
        Ok(code) => code,
        Err(error) => {
            let code = match error.code.as_str() {
                "INVALID_ARGUMENT"
                | "REPLAY_PEER_INELIGIBLE"
                | "REPLAY_PEER_LIMIT"
                | "FIXTURE_SOURCE_CHANGED"
                | "FIXTURE_PARSER_VERSION" => 2,
                "REQUEST_CONFLICT" => 4,
                "STORAGE_UNAVAILABLE" | "NODE_RUNTIME_MISSING" | "NODE_RUNTIME_START_TIMEOUT" => 5,
                _ => 1,
            };
            eprintln!("{error}");
            let _ = print_json(&serial_workbench_core::RpcReply::Failure {
                ok: serial_workbench_core::False,
                error,
            });
            code
        }
    }
}

fn run_stdio(args: &[OsString]) -> HostResult<u8> {
    match args {
        [action, capture, definition, target] if action == "create" => {
            let definition: Definition = read_json(Path::new(definition))?;
            // Canonical Base64 is already enforced by the Core Bytes contract.
            definition.validate()?;
            let parser_pins = definition
                .protocol
                .as_ref()
                .map(protocol::Definition::pin)
                .transpose()?;
            let capture = std::path::absolute(capture)
                .map_err(|_| invalid("Cannot resolve the fixture capture path"))?;
            let reader = ReplayReader::open_with_budget(
                &capture,
                ReplayMode::Fastest,
                Some(MAX_DOCUMENT_BYTES),
            )?;
            reader.verify_recorded_peer_budget()?;
            let records = (0..reader.archive.index.records.len())
                .map(|index| {
                    reader
                        .archive
                        .read_verified_record(index)
                        .map(|(record, _, _)| record)
                })
                .collect::<HostResult<Vec<_>>>()?;
            reader.archive.ensure_directory()?;
            let fixture = Fixture {
                schema_version: VERSION,
                engine_version: if parser_pins.is_some() {
                    protocol::ENGINE_VERSION
                } else {
                    RAW_ENGINE_VERSION
                },
                source_sha256: records_digest(&records)?,
                records,
                definition,
                parser_pins,
            };
            fixture.peer()?;
            export(&fixture, Path::new(target))
        }
        [action, source, target] if action == "export" => {
            let fixture: Fixture = read_json(Path::new(source))?;
            fixture.peer()?;
            export(&fixture, Path::new(target))
        }
        [action, source] if action == "run" => {
            let fixture: Fixture = read_json(Path::new(source))?;
            let report = execute(&fixture)?;
            print_json(&report)?;
            Ok(u8::from(!report.ok))
        }
        _ => Err(invalid("Invalid offline fixture arguments")),
    }
}

impl Fixture {
    fn peer(&self) -> HostResult<RecordedPeer> {
        if self.schema_version != VERSION
            || !matches!(
                (
                    &self.definition.protocol,
                    &self.parser_pins,
                    self.engine_version
                ),
                (None, None, RAW_ENGINE_VERSION) | (Some(_), Some(_), protocol::ENGINE_VERSION)
            )
        {
            return Err(invalid("Unsupported fixture schema or executor version"));
        }
        self.definition.validate()?;
        if self.records.is_empty() || self.records.len() > MAX_RECORDS {
            return Err(invalid("Fixture record count is outside its budget"));
        }
        if self
            .records
            .iter()
            .enumerate()
            .any(|(index, record)| record.record_ordinal.get() != index as u64 + 1)
        {
            return Err(invalid(
                "Fixture recording ordinals must start at one and be continuous",
            ));
        }
        if records_digest(&self.records)? != self.source_sha256 {
            return Err(HostError::new(
                "FIXTURE_SOURCE_CHANGED",
                "Fixture recording digest does not match its records",
            ));
        }
        RecordedPeer::from_records(self.records.iter().cloned().map(Ok))
    }
}

impl Definition {
    fn validate(&self) -> HostResult<()> {
        if self.schema_version != VERSION
            || self.clock.tick_ns.get() == 0
            || !(1..=MAX_RECORDS).contains(&self.turns.len())
        {
            return Err(invalid(
                "Fixture definition requires version 1, a positive tick and at least one turn",
            ));
        }
        if let Some(protocol) = &self.protocol {
            protocol.validate()?;
        }
        let (mut frames, mut total_bytes) = (0, 0);
        let mut request_bytes = 0;
        for bytes in
            self.preamble_base64
                .iter()
                .chain(self.turns.iter().flat_map(|turn| {
                    std::iter::once(&turn.request_base64).chain(&turn.responses_base64)
                }))
        {
            frames += 1;
            let size = decode(bytes)?.len();
            total_bytes += size;
            if size == 0 || frames > MAX_RECORDS || total_bytes > MAX_BYTES {
                return Err(invalid(
                    "Fixture definition bytes or frame count are outside their budget",
                ));
            }
        }
        for turn in &self.turns {
            request_bytes += decode(&turn.request_base64)?.len() as u64;
        }
        // Each request byte can consume one tick. Each recorded RX consumes at most one more.
        if self
            .clock
            .tick_ns
            .get()
            .checked_mul(request_bytes + MAX_RECORDS as u64)
            .and_then(|delta| self.clock.start_ns.get().checked_add(delta))
            .is_none()
        {
            return Err(invalid("Fixture clock range overflows"));
        }
        Ok(())
    }
}

fn execute(fixture: &Fixture) -> HostResult<Report<'_>> {
    let mut peer = fixture.peer()?;
    let definition = &fixture.definition;
    let mut report = Report {
        schema_version: VERSION,
        engine_version: fixture.engine_version,
        source_sha256: &fixture.source_sha256,
        seed: definition.seed,
        completed_turns: 0,
        compared_response_records: 0,
        virtual_time_ns: definition.clock.start_ns,
        received: definition.protocol.as_ref().map(|_| Vec::new()),
        parser_pins: fixture.parser_pins.as_ref(),
        compared_frames: None,
        ok: false,
        failure: None,
    };
    let mut seed = definition.seed.get();
    let mut at_end = false;
    let tick = definition.clock.tick_ns;
    if !report.compare(
        &definition.preamble_base64,
        peer.preamble(),
        "definition.preambleBase64",
        tick,
    ) {
        return Ok(report);
    }
    for (index, turn) in definition.turns.iter().enumerate() {
        let path = format!("definition.turns[{index}].requestBase64");
        if at_end {
            report.failure = Some(Failure::request("unexpected_turn", path, 0));
            return Ok(report);
        }
        let request = decode(&turn.request_base64)?;
        let mut offset = 0;
        while offset < request.len() {
            // Versioned deterministic chunking. The seed affects only transport splits.
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            let end = request
                .len()
                .min(offset + (((seed >> 32) as usize) % MAX_CHUNK_BYTES) + 1);
            report.advance(tick);
            let matched = match peer.submit_located(&request[offset..end]) {
                Ok(matched) => matched,
                Err(PeerSubmitError::Mismatch { offset, .. }) => {
                    report.failure = Some(Failure::request("request_mismatch", path, offset));
                    return Ok(report);
                }
                Err(PeerSubmitError::Unavailable(error)) => return Err(error),
            };
            offset = end;
            if matched.completed_turns == index {
                continue;
            }
            report.completed_turns = matched.completed_turns;
            if offset != request.len() {
                report.failure = Some(Failure::request("request_mismatch", path, offset));
                return Ok(report);
            }
            if !report.compare(
                &turn.responses_base64,
                matched.responses,
                &format!("definition.turns[{index}].responsesBase64"),
                tick,
            ) {
                return Ok(report);
            }
            at_end = matched.at_end;
        }
        if report.completed_turns == index {
            report.failure = Some(Failure::request("incomplete_request", path, offset));
            return Ok(report);
        }
    }
    if !at_end {
        report.failure = Some(Failure::request(
            "missing_turn",
            format!("definition.turns[{}]", definition.turns.len()),
            0,
        ));
    }
    if report.failure.is_none()
        && let (Some(protocol), Some(pins), Some(received)) = (
            &definition.protocol,
            &fixture.parser_pins,
            report.received.take(),
        )
    {
        let result = protocol.compare(pins, &fixture.records, &received)?;
        report.compared_frames = Some(result.compared_frames);
        report.failure = result.failure;
    }
    report.ok = report.failure.is_none();
    Ok(report)
}

impl Report<'_> {
    fn advance(&mut self, tick: U64) {
        self.virtual_time_ns = (self.virtual_time_ns.get() + tick.get()).into();
    }

    fn compare(
        &mut self,
        expected: &[Bytes],
        actual: &[ReplayPeerResponse],
        path: &str,
        tick: U64,
    ) -> bool {
        for index in 0..expected.len().max(actual.len()) {
            let wanted = expected.get(index);
            let received = actual.get(index);
            if received.is_some() {
                self.advance(tick);
            }
            if wanted != received.map(|received| &received.bytes_base64) {
                self.failure = Some(Failure {
                    code: match (wanted, received) {
                        (None, _) => "unexpected_response",
                        (_, None) => "missing_response",
                        _ => "response_mismatch",
                    },
                    path: format!("{path}[{index}]"),
                    record_ordinal: received.map(|received| received.record_ordinal),
                    request_byte_offset: None,
                });
                return false;
            }
            if let (Some(received), Some(observations)) = (received, &mut self.received) {
                observations.push((received.record_ordinal, self.virtual_time_ns));
            }
            self.compared_response_records += 1;
        }
        true
    }
}

impl Failure {
    fn request(code: &'static str, path: String, offset: usize) -> Self {
        Self {
            code,
            path,
            record_ordinal: None,
            request_byte_offset: Some(offset),
        }
    }
}

fn records_digest(records: &[CaptureRecord]) -> HostResult<Digest> {
    let encoded =
        serde_json::to_vec(records).map_err(|_| invalid("Fixture recording cannot be encoded"))?;
    Digest::try_from(format!("{:x}", Sha256::digest(encoded)).as_str())
}

fn decode(bytes: &Bytes) -> HostResult<Vec<u8>> {
    STANDARD
        .decode(bytes.as_str())
        .map_err(|_| invalid("Fixture frame must be standard Base64"))
}

fn read_json<T: DeserializeOwned>(path: &Path) -> HostResult<T> {
    if !fs::metadata(path).is_ok_and(|value| value.is_file()) {
        return Err(invalid("Fixture input must be a regular file"));
    }
    let mut data = Vec::new();
    File::open(path)
        .and_then(|file| file.take(MAX_DOCUMENT_BYTES + 1).read_to_end(&mut data))
        .map_err(|_| invalid("Cannot read fixture JSON file"))?;
    if data.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(invalid("Fixture JSON exceeds the file budget"));
    }
    serde_json::from_slice(&data).map_err(|error| {
        invalid(format!(
            "Invalid fixture JSON at line {}, column {}",
            error.line(),
            error.column()
        ))
    })
}

fn export(fixture: &Fixture, target: &Path) -> HostResult<u8> {
    let encoded = serde_json::to_vec(fixture).map_err(|_| invalid("Fixture cannot be encoded"))?;
    if encoded.len() as u64 >= MAX_DOCUMENT_BYTES {
        return Err(invalid("Fixture JSON exceeds the file budget"));
    }
    let target =
        std::path::absolute(target).map_err(|_| invalid("Cannot resolve fixture destination"))?;
    let parent = target
        .parent()
        .ok_or_else(|| invalid("Fixture destination requires a file name"))?;
    let unavailable = || {
        HostError::new(
            "STORAGE_UNAVAILABLE",
            "Cannot write fixture to the destination",
        )
    };
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| unavailable())?;
    file.write_all(&encoded)
        .and_then(|()| file.write_all(b"\n"))
        .and_then(|()| file.as_file().sync_all())
        .map_err(|_| unavailable())?;
    file.persist_noclobber(&target).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            HostError::new("REQUEST_CONFLICT", "Fixture destination already exists")
        } else {
            unavailable()
        }
    })?;
    print_json(&Exported {
        schema_version: VERSION,
        engine_version: fixture.engine_version,
        source_sha256: &fixture.source_sha256,
        record_count: fixture.records.len(),
        parser_pins: fixture.parser_pins.as_ref(),
    })?;
    Ok(0)
}

fn print_json(value: &impl Serialize) -> HostResult<()> {
    let unavailable = || HostError::new("OUTPUT_UNAVAILABLE", "Cannot write fixture report");
    let mut output = std::io::stdout().lock();
    serde_json::to_writer(&mut output, value).map_err(|_| unavailable())?;
    output.write_all(b"\n").map_err(|_| unavailable())
}

fn invalid(message: impl Into<String>) -> HostError {
    HostError::new("INVALID_ARGUMENT", message)
}
