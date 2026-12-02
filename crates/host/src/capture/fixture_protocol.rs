//! Deterministic projection into the product's signed protocol handlers.
use super::{Failure, invalid};
use crate::{
    node_packages::{VerifiedNodePackage, fixture_parser},
    node_runtime::{NodeRuntimeLimits, installed_node_resource_root, verify_node_runtime},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use serial_workbench_core::{
    Bytes, CaptureEntry, CaptureRecord, Digest, HostError, HostResult, NodePackageId,
    NodePackageVersion, RawEvent, RawPayload, U64, bundled_node_runtime_release,
};
use std::{
    io::{Cursor, Read},
    sync::atomic::AtomicBool,
};
use zip::ZipArchive;

pub(super) const ENGINE_VERSION: u8 = 2;
const FRAMING: &str = "swb.reference.framing.scan";
const FIELDS: &str = "swb.reference.fields.decode";
const MAX_EVENTS: u64 = 1024;
const MAX_FRAMES: usize = 128;
const MAX_FRAME_BYTES: usize = 4096;
const MAX_RX_BYTES: usize = 65_536;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Definition {
    framing: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fields: Option<FieldParams>,
    expected_frames: Vec<FrameExpectation>,
    #[serde(default)]
    expected_incomplete_bytes: usize,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FieldParams {
    definition: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    definition_format: Option<FieldFormat>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum FieldFormat {
    Json,
    Yaml,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FrameExpectation {
    bytes_base64: Bytes,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    readings: Option<Vec<Value>>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ParserPins {
    node_version: NodePackageVersion,
    framing: PackagePin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fields: Option<PackagePin>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PackagePin {
    id: NodePackageId,
    version: NodePackageVersion,
    archive_sha256: Digest,
}

impl From<&VerifiedNodePackage> for PackagePin {
    fn from(package: &VerifiedNodePackage) -> Self {
        Self {
            id: package.manifest().id.clone(),
            version: package.manifest().version.clone(),
            archive_sha256: package.archive_sha256().clone(),
        }
    }
}

struct Parsers {
    framing: VerifiedNodePackage,
    fields: Option<VerifiedNodePackage>,
}

impl Parsers {
    fn load(with_fields: bool) -> HostResult<Self> {
        Ok(Self {
            framing: fixture_parser(FRAMING)?,
            fields: with_fields.then(|| fixture_parser(FIELDS)).transpose()?,
        })
    }

    fn pins(&self) -> ParserPins {
        ParserPins {
            node_version: bundled_node_runtime_release().version.clone(),
            framing: (&self.framing).into(),
            fields: self.fields.as_ref().map(Into::into),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Received<'a> {
    event: &'a RawEvent,
    time_ns: U64,
    #[serde(skip)]
    ordinal: U64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Input<'a> {
    framing_module: String,
    fields_module: Option<String>,
    framing: Value,
    fields: Option<&'a FieldParams>,
    events: Vec<Received<'a>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum NodeResult {
    Outcome(Frames),
    Rejected { error: NodeFailure },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum NodeFailure {
    Framing,
    OutputLimit,
    Executor,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Frames {
    frames: Vec<Frame>,
    incomplete_bytes: usize,
    limit_reached: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Frame {
    bytes_base64: Bytes,
    event_start: U64,
    decoded: Option<Decoded>,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Decoded {
    Decoded { readings: Vec<Value> },
    Invalid {},
}

pub(super) struct Assertions {
    pub(super) compared_frames: usize,
    pub(super) failure: Option<Failure>,
}

impl Definition {
    pub(super) fn validate(&self) -> HostResult<()> {
        if self.framing.contains_key("startEventSeq")
            || self.framing.contains_key("endEventSeq")
            || self.framing.contains_key("startByte")
            || self.expected_incomplete_bytes > MAX_RX_BYTES
            || self.expected_frames.len() > MAX_FRAMES
            || self.expected_frames.iter().any(|frame| {
                STANDARD
                    .decode(frame.bytes_base64.as_str())
                    .map_or(true, |bytes| {
                        bytes.is_empty() || bytes.len() > MAX_FRAME_BYTES
                    })
                    || frame.readings.is_some() != self.fields.is_some()
                    || frame
                        .readings
                        .as_ref()
                        .is_some_and(|readings| readings.len() > 128)
            })
        {
            return Err(invalid(
                "Fixture protocol assertions or framing range are invalid",
            ));
        }
        Ok(())
    }

    pub(super) fn pin(&self) -> HostResult<ParserPins> {
        let parsers = Parsers::load(self.fields.is_some())?;
        self.validate_params(&parsers, &self.framing_params(1, 2))?;
        Ok(parsers.pins())
    }

    fn framing_params(&self, start: u64, end: u64) -> Value {
        let mut params = self.framing.clone();
        params.insert("startEventSeq".into(), Value::String(start.to_string()));
        params.insert("endEventSeq".into(), Value::String(end.to_string()));
        Value::Object(params)
    }

    fn validate_params(&self, parsers: &Parsers, framing: &Value) -> HostResult<()> {
        validate_action(&parsers.framing, FRAMING, framing)?;
        if let (Some(fields), Some(parser)) = (&self.fields, &parsers.fields) {
            let mut params = serde_json::to_value(fields).map_err(|_| executor_error())?;
            params["bytesBase64"] = Value::String("AA==".into());
            validate_action(parser, FIELDS, &params)?;
        }
        Ok(())
    }

    pub(super) fn compare(
        &self,
        pins: &ParserPins,
        records: &[CaptureRecord],
        received: &[(U64, U64)],
    ) -> HostResult<Assertions> {
        let parsers = Parsers::load(self.fields.is_some())?;
        if &parsers.pins() != pins {
            return Err(HostError::new(
                "FIXTURE_PARSER_VERSION",
                "Recorded parser or Node version is unavailable",
            ));
        }
        let events = project(records, received)?;
        let (start, end) = match events.first().zip(events.last()) {
            Some((first, last)) => {
                let start = first.event.event_seq.get();
                let end = last
                    .event
                    .event_seq
                    .get()
                    .checked_add(1)
                    .filter(|end| end.saturating_sub(start) <= MAX_EVENTS)
                    .ok_or_else(|| invalid("Fixture protocol RX event span exceeds 1024"))?;
                (start, end)
            }
            None => (1, 2),
        };
        let framing = self.framing_params(start, end);
        self.validate_params(&parsers, &framing)?;
        let input = Input {
            framing_module: module(&parsers.framing)?,
            fields_module: parsers.fields.as_ref().map(module).transpose()?,
            framing,
            fields: self.fields.as_ref(),
            events,
        };
        let encoded = serde_json::to_vec(&input).map_err(|_| executor_error())?;
        if encoded.len() > 2 * 1024 * 1024 {
            return Err(invalid("Fixture protocol input exceeds the process budget"));
        }
        let limits = NodeRuntimeLimits {
            max_output_bytes: 1024 * 1024,
            ..NodeRuntimeLimits::default()
        };
        let cancel = AtomicBool::new(false);
        let root = installed_node_resource_root()?;
        let runtime = verify_node_runtime(&root, &limits, &cancel)?;
        let output = runtime.run_fixture_program(
            include_str!("fixture-protocol.mjs"),
            encoded,
            &limits,
            &cancel,
        )?;
        let result: NodeResult = serde_json::from_slice(&output).map_err(|_| executor_error())?;
        Ok(match result {
            NodeResult::Outcome(frames) => self.compare_frames(frames, &input.events),
            NodeResult::Rejected {
                error: NodeFailure::Framing,
            } => failed(
                0,
                "framing_rejected",
                "definition.protocol.framing".into(),
                None,
            ),
            NodeResult::Rejected {
                error: NodeFailure::OutputLimit,
            } => failed(0, "parser_output_limit", "definition.protocol".into(), None),
            NodeResult::Rejected {
                error: NodeFailure::Executor,
            } => return Err(executor_error()),
        })
    }

    fn compare_frames(&self, actual: Frames, events: &[Received<'_>]) -> Assertions {
        let frame_path = "definition.protocol.expectedFrames";
        if actual.limit_reached {
            return failed(0, "parser_frame_limit", frame_path.into(), None);
        }
        for index in 0..self.expected_frames.len().max(actual.frames.len()) {
            let expected = self.expected_frames.get(index);
            let frame = actual.frames.get(index);
            let path = format!("{frame_path}[{index}]");
            let ordinal = frame.and_then(|frame| {
                events
                    .iter()
                    .find(|event| event.event.event_seq == frame.event_start)
                    .map(|event| event.ordinal)
            });
            let (Some(expected), Some(frame)) = (expected, frame) else {
                let code = if expected.is_none() {
                    "unexpected_frame"
                } else {
                    "missing_frame"
                };
                return failed(index, code, path, ordinal);
            };
            if expected.bytes_base64 != frame.bytes_base64 {
                return failed(
                    index,
                    "frame_mismatch",
                    format!("{path}.bytesBase64"),
                    ordinal,
                );
            }
            if let Some(expected) = &expected.readings {
                let Some(Decoded::Decoded { readings }) = &frame.decoded else {
                    return failed(
                        index,
                        "field_decode_rejected",
                        format!("{path}.readings"),
                        ordinal,
                    );
                };
                if let Some(field) = (0..expected.len().max(readings.len()))
                    .find(|&i| expected.get(i) != readings.get(i))
                {
                    return failed(
                        index,
                        "field_mismatch",
                        format!("{path}.readings[{field}]"),
                        ordinal,
                    );
                }
            }
        }
        let count = actual.frames.len();
        if self.expected_incomplete_bytes != actual.incomplete_bytes {
            return failed(
                count,
                "incomplete_bytes_mismatch",
                "definition.protocol.expectedIncompleteBytes".into(),
                None,
            );
        }
        Assertions {
            compared_frames: count,
            failure: None,
        }
    }
}

fn project<'a>(
    records: &'a [CaptureRecord],
    received: &[(U64, U64)],
) -> HostResult<Vec<Received<'a>>> {
    let mut wire_bytes = 0;
    received
        .iter()
        .map(|&(ordinal, time_ns)| {
            let record = ordinal
                .get()
                .checked_sub(1)
                .and_then(|index| records.get(index as usize))
                .ok_or_else(executor_error)?;
            let CaptureEntry::Event(event) = &record.entry else {
                return Err(executor_error());
            };
            let RawPayload::Rx(rx) = &event.payload else {
                return Err(executor_error());
            };
            wire_bytes += rx.byte_end.get() - rx.byte_start.get();
            if wire_bytes > MAX_RX_BYTES as u64 {
                return Err(invalid("Fixture protocol RX exceeds 65536 bytes"));
            }
            Ok(Received {
                event,
                time_ns,
                ordinal,
            })
        })
        .collect()
}

fn validate_action(package: &VerifiedNodePackage, action: &str, params: &Value) -> HostResult<()> {
    let spec = package
        .manifest()
        .contributes
        .parsers
        .iter()
        .find(|spec| spec.action_id.as_str() == action)
        .ok_or_else(executor_error)?;
    let schema = serde_json::to_value(&spec.input_schema).map_err(|_| executor_error())?;
    let validator = jsonschema::options()
        .offline()
        .build(&schema)
        .map_err(|_| executor_error())?;
    if !validator.is_valid(params) {
        return Err(invalid(
            "Fixture protocol rules violate the bundled parser input schema",
        ));
    }
    Ok(())
}

fn module(package: &VerifiedNodePackage) -> HostResult<String> {
    let mut archive =
        ZipArchive::new(Cursor::new(package.archive_bytes())).map_err(|_| executor_error())?;
    let file = archive
        .by_name(package.manifest().main.as_str())
        .map_err(|_| executor_error())?;
    if file.size() == 0 || file.size() > 1024 * 1024 {
        return Err(executor_error());
    }
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| executor_error())?;
    if bytes.len() > 1024 * 1024 {
        return Err(executor_error());
    }
    Ok(STANDARD.encode(bytes))
}

fn failed(
    compared_frames: usize,
    code: &'static str,
    path: String,
    ordinal: Option<U64>,
) -> Assertions {
    Assertions {
        compared_frames,
        failure: Some(Failure {
            code,
            path,
            record_ordinal: ordinal,
            request_byte_offset: None,
        }),
    }
}

fn executor_error() -> HostError {
    HostError::new(
        "FIXTURE_PARSER_FAILED",
        "The fixed protocol executor returned an invalid result",
    )
}
