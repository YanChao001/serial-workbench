use serde_json::{Value, json};
use serial_workbench_core::{CaptureEntry, SerialConfiguration};
use serial_workbench_host::capture::{
    format::CaptureSource,
    writer::{CaptureLimits, CaptureWriter},
};
use std::{fs, path::Path, process::Output, time::Duration};
use tokio::{process::Command, time::timeout};

const FIRST_REQUEST: &str = "MDEyMzQ1Njc4OWFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6QUJDRA==";
const MISMATCHED_REQUEST: &str = "MDEyMzQ1Njc4OWFiY2RlZmdoaWpabG1ub3BxcnN0dXZ3eHl6QUJDRA==";

fn write_json(directory: &Path, name: &str, value: &Value) {
    fs::write(directory.join(name), serde_json::to_vec(value).unwrap()).unwrap();
}

fn definition() -> Value {
    json!({
        "schemaVersion": 1,
        "virtualPort": "recorded",
        "clock": {"startNs": "1000", "tickNs": "5"},
        "seed": "42",
        "preambleBase64": ["cmVhZHkK"],
        "turns": [
            {"requestBase64": FIRST_REQUEST, "responsesBase64": ["T0s6", "NDIK"]},
            {"requestBase64": "UT8=", "responsesBase64": ["ZG9uZQo="]}
        ]
    })
}

fn event(sequence: u64, kind: &str, payload: Value) -> CaptureEntry {
    CaptureEntry::Event(
        serde_json::from_value(json!({
            "hostId": "peer-host", "instanceEpoch": "1",
            "sessionId": "peer-session", "sessionEpoch": "3",
            "eventSeq": sequence.to_string(), "configurationRevision": "1",
            "time": {"clockId": "peer-clock", "sourceMonoNs": sequence.to_string(),
                "receivedWallTime": "2026-11-28T08:00:00Z",
                "precision": {"source": "host_read", "resolutionNs": "1", "syncMethod": "none"}},
            "kind": kind, "payload": payload
        }))
        .unwrap(),
    )
}

fn rx(sequence: u64, start: &str, end: &str, bytes: &str) -> CaptureEntry {
    event(
        sequence,
        "rx",
        json!({"byteStart": start, "byteEnd": end, "bytesBase64": bytes}),
    )
}

fn request(sequence: u64, operation: &str, start: &str, end: &str, bytes: &str) -> CaptureEntry {
    event(
        sequence,
        "tx_intent",
        json!({
            "operationId": operation, "byteStart": start, "byteEnd": end, "bytesBase64": bytes
        }),
    )
}

fn receipt(sequence: u64, operation: &str, range: [&str; 3], bytes: &str) -> CaptureEntry {
    let [start, end, length] = range;
    event(
        sequence,
        "tx",
        json!({
            "operationId": operation, "sessionId": "peer-session", "sessionEpoch": "3",
            "outcome": "accepted", "byteStart": start, "byteEnd": end, "bytesBase64": bytes,
            "acceptedRanges": [{"start": "0", "end": length}], "unknownRanges": [],
            "peerAcknowledged": false
        }),
    )
}

fn capture(directory: &Path, finish: bool) {
    let configuration = SerialConfiguration::default();
    let source: CaptureSource = serde_json::from_value(json!({
        "hostId": "peer-host", "instanceEpoch": "1", "sessionId": "peer-session",
        "sessionEpoch": "3", "configurationDigest": "0".repeat(64), "configuration": configuration,
        "timePrecision": {"source": "host_read", "resolutionNs": "1", "syncMethod": "none"}
    }))
    .unwrap();
    let mut writer = CaptureWriter::create(
        &directory.canonicalize().unwrap().join("封存录制"),
        vec![source],
        CaptureLimits::default(),
    )
    .unwrap();
    // Hand-authored peer transcript and independent fixture expectations. The reply to the
    // first request is two Raw records. Time and request fragmenting are set by the definition.
    let records = [
        rx(1, "0", "6", "cmVhZHkK"),
        request(2, "first", "0", "40", FIRST_REQUEST),
        receipt(3, "first", ["0", "40", "40"], FIRST_REQUEST),
        rx(4, "6", "9", "T0s6"),
        rx(5, "9", "12", "NDIK"),
        request(6, "second", "40", "42", "UT8="),
        receipt(7, "second", ["40", "42", "2"], "UT8="),
        rx(8, "12", "17", "ZG9uZQo="),
    ];
    for (index, record) in records.into_iter().enumerate() {
        writer.push(record, index as u64).unwrap();
    }
    if finish {
        writer.finish().unwrap();
    }
}

async fn cli(directory: &Path, args: &[&str]) -> Output {
    let executable = std::env::var_os("SWB_TEST_FIXTURE_CLI_BIN")
        .unwrap_or_else(|| env!("CARGO_BIN_EXE_serial-workbench-cli").into());
    let mut command = Command::new(executable);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    timeout(
        Duration::from_secs(15),
        command
            .current_dir(directory)
            .env("SWB_PROFILE", directory.join("profile-must-stay-absent"))
            .arg("fixture")
            .args(args)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .unwrap()
    .unwrap()
}

fn result(output: &Output, code: i32) -> Value {
    assert_eq!(
        output.status.code(),
        Some(code),
        "stdout={} stderr={}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("one JSON report")
}

async fn create(directory: &Path) -> Value {
    write_json(directory, "definition.json", &definition());
    result(
        &cli(
            directory,
            &[
                "create",
                "--capture",
                "封存录制",
                "--definition",
                "definition.json",
                "--out",
                "夹具.json",
            ],
        )
        .await,
        0,
    )
}

#[tokio::test]
#[ignore = "Requires cargo build for the adjacent same-candidate Host and CLI"]
async fn sealed_capture_exports_once_and_runs_reproducibly_without_profile() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, true);
    let export = create(path).await;
    assert_eq!(export["recordCount"], 8);
    let bytes = fs::read(path.join("夹具.json")).unwrap();
    let copy = cli(
        path,
        &["export", "--fixture", "夹具.json", "--out", "copy.json"],
    )
    .await;
    assert_eq!(result(&copy, 0), export);
    assert_eq!(fs::read(path.join("copy.json")).unwrap(), bytes);
    let existing = cli(
        path,
        &["export", "--fixture", "copy.json", "--out", "夹具.json"],
    )
    .await;
    assert_eq!(result(&existing, 4)["error"]["code"], "REQUEST_CONFLICT");
    assert_eq!(fs::read(path.join("夹具.json")).unwrap(), bytes);

    let first = cli(path, &["run", "--fixture", "夹具.json"]).await;
    let repeated = cli(path, &["run", "--fixture", "copy.json"]).await;
    let report = result(&first, 0);
    assert_eq!(first.stdout, repeated.stdout);
    assert_eq!(
        report,
        json!({
            "schemaVersion": 1, "engineVersion": 1, "sourceSha256": export["sourceSha256"],
            "seed": "42", "completedTurns": 2, "comparedResponseRecords": 4,
            "virtualTimeNs": "1045", "ok": true,
        })
    );

    let mut seeded: Value = serde_json::from_slice(&bytes).unwrap();
    seeded["definition"]["seed"] = json!("43");
    write_json(path, "different-seed.json", &seeded);
    let changed = result(
        &cli(path, &["run", "--fixture", "different-seed.json"]).await,
        0,
    );
    assert_eq!(changed["virtualTimeNs"], "1040");
    assert_eq!(changed["comparedResponseRecords"], 4);
    assert!(!path.join("profile-must-stay-absent").exists());
}

#[tokio::test]
#[ignore = "Requires cargo build for the adjacent same-candidate Host and CLI"]
async fn assertions_identify_request_offsets_and_source_records_without_exposing_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, true);
    create(path).await;
    let source: Value = serde_json::from_slice(&fs::read(path.join("夹具.json")).unwrap()).unwrap();
    let mut wrong_request = source.clone();
    wrong_request["definition"]["turns"][0]["requestBase64"] = json!(MISMATCHED_REQUEST);
    write_json(path, "wrong-request.json", &wrong_request);
    let result_json = result(
        &cli(path, &["run", "--fixture", "wrong-request.json"]).await,
        1,
    );
    assert_eq!(result_json["completedTurns"], 0);
    assert_eq!(
        result_json["failure"],
        json!({
            "code": "request_mismatch", "path": "definition.turns[0].requestBase64", "requestByteOffset": 20
        })
    );

    let mut wrong_frame = source;
    wrong_frame["definition"]["turns"][0]["responsesBase64"][1] = json!("NDMK");
    write_json(path, "wrong-frame.json", &wrong_frame);
    let result_json = result(
        &cli(path, &["run", "--fixture", "wrong-frame.json"]).await,
        1,
    );
    assert_eq!(result_json["comparedResponseRecords"], 2);
    assert_eq!(
        result_json["failure"],
        json!({
            "code": "response_mismatch", "path": "definition.turns[0].responsesBase64[1]", "recordOrdinal": "5"
        })
    );
}

#[tokio::test]
#[ignore = "Requires cargo build for the adjacent same-candidate Host and CLI"]
async fn rejects_open_sources_future_versions_and_modified_records() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, false);
    write_json(path, "definition.json", &definition());
    let run = cli(
        path,
        &[
            "create",
            "--capture",
            "封存录制",
            "--definition",
            "definition.json",
            "--out",
            "open.json",
        ],
    )
    .await;
    assert!(!run.status.success());
    assert!(!path.join("open.json").exists());

    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, true);
    create(path).await;
    let fixture: Value =
        serde_json::from_slice(&fs::read(path.join("夹具.json")).unwrap()).unwrap();
    let mut future = fixture.clone();
    future["engineVersion"] = json!(2);
    write_json(path, "future.json", &future);
    let rejected = result(&cli(path, &["run", "--fixture", "future.json"]).await, 2);
    assert_eq!(rejected["error"]["code"], "INVALID_ARGUMENT");
    let mut tampered = fixture;
    tampered["records"][0]["entry"]["value"]["payload"]["bytesBase64"] = json!("d3JvbmcK");
    write_json(path, "edited.json", &tampered);
    let rejected = result(&cli(path, &["run", "--fixture", "edited.json"]).await, 2);
    assert_eq!(rejected["error"]["code"], "FIXTURE_SOURCE_CHANGED");
}

async fn create_protocol(path: &Path, definition: &Value) -> Value {
    write_json(path, "protocol.json", definition);
    result(
        &cli(
            path,
            &[
                "create",
                "--capture",
                "封存录制",
                "--definition",
                "protocol.json",
                "--out",
                "protocol-fixture.json",
            ],
        )
        .await,
        0,
    )
}

fn expected_reading(byte: u8) -> Value {
    json!({
        "id": "head", "kind": "integer", "rawValue": byte.to_string(),
        "rawHex": format!("{byte:02X}"), "value": byte.to_string(),
        "bytes": {"start": 0, "end": 1}
    })
}

#[tokio::test]
#[ignore = "Requires a same-candidate adjacent Host with the verified bundled Node layout"]
async fn signed_protocol_matches_cross_record_frames_and_field_readings() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, true);
    let mut definition = definition();
    definition["protocol"] = json!({
        "framing": {"fixedLength": 6},
        "fields": {
            "definition": json!({"version": "1", "byteLength": 6, "fields": [
                {"id": "head", "kind": "integer", "byteOffset": 0, "width": 1, "order": "big"}
            ]}).to_string()
        },
        "expectedFrames": [
            {"bytesBase64": "cmVhZHkK", "readings": [expected_reading(b'r')]},
            {"bytesBase64": "T0s6NDIK", "readings": [expected_reading(b'O')]}
        ],
        "expectedIncompleteBytes": 5
    });
    let exported = create_protocol(path, &definition).await;
    assert_eq!(exported["engineVersion"], 2);
    assert_eq!(
        exported["parserPins"]["framing"]["id"],
        "swb.reference.framing"
    );
    assert_eq!(
        exported["parserPins"]["fields"]["id"],
        "swb.reference.fields"
    );
    let args = ["run", "--fixture", "protocol-fixture.json"];
    let first = cli(path, &args).await;
    let second = cli(path, &args).await;
    let report = result(&first, 0);
    assert_eq!(first.stdout, second.stdout);
    assert_eq!(report["parserPins"], exported["parserPins"]);
    assert_eq!(report["comparedFrames"], 2);
    assert_eq!(report["comparedResponseRecords"], 4);
    assert_eq!(report["virtualTimeNs"], "1045");

    let fixture: Value =
        serde_json::from_slice(&fs::read(path.join("protocol-fixture.json")).unwrap()).unwrap();
    let mut frame = fixture.clone();
    frame["definition"]["protocol"]["expectedFrames"][1]["bytesBase64"] = json!("T0s6NDMK");
    write_json(path, "frame.json", &frame);
    let mismatch = result(&cli(path, &["run", "--fixture", "frame.json"]).await, 1);
    assert_eq!(
        mismatch["failure"],
        json!({
            "code":"frame_mismatch", "path":"definition.protocol.expectedFrames[1].bytesBase64", "recordOrdinal":"4"
        })
    );

    let mut field = fixture.clone();
    field["definition"]["protocol"]["expectedFrames"][1]["readings"][0]["value"] = json!("80");
    write_json(path, "field.json", &field);
    let mismatch = result(&cli(path, &["run", "--fixture", "field.json"]).await, 1);
    assert_eq!(
        mismatch["failure"],
        json!({
            "code":"field_mismatch", "path":"definition.protocol.expectedFrames[1].readings[0]", "recordOrdinal":"4"
        })
    );

    let mut altered_pin = fixture;
    altered_pin["parserPins"]["fields"]["archiveSha256"] = json!("0".repeat(64));
    write_json(path, "unavailable.json", &altered_pin);
    let unavailable = result(
        &cli(path, &["run", "--fixture", "unavailable.json"]).await,
        2,
    );
    assert_eq!(unavailable["error"]["code"], "FIXTURE_PARSER_VERSION");
    assert!(!path.join("profile-must-stay-absent").exists());
}

#[tokio::test]
#[ignore = "Requires a same-candidate adjacent Host with the verified bundled Node layout"]
async fn signed_idle_framing_uses_the_virtual_clock_and_keeps_the_open_tail() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    capture(path, true);
    let mut definition = definition();
    definition["clock"]["tickNs"] = json!("1000000");
    definition["protocol"] = json!({
        "framing": {"idleTimeoutMs": 2},
        "expectedFrames": [{"bytesBase64": "cmVhZHkK"}, {"bytesBase64": "T0s6NDIK"}],
        "expectedIncompleteBytes": 5
    });
    let receipt = create_protocol(path, &definition).await;
    assert!(receipt["parserPins"].get("fields").is_none());
    let ran = result(
        &cli(path, &["run", "--fixture", "protocol-fixture.json"]).await,
        0,
    );
    assert_eq!(ran["comparedFrames"], 2);
    assert_eq!(ran["virtualTimeNs"], "9001000");

    let mut fixture: Value =
        serde_json::from_slice(&fs::read(path.join("protocol-fixture.json")).unwrap()).unwrap();
    fixture["definition"]["clock"]["tickNs"] = json!("100000");
    write_json(path, "different-clock.json", &fixture);
    let mismatch = result(
        &cli(path, &["run", "--fixture", "different-clock.json"]).await,
        1,
    );
    assert_eq!(mismatch["failure"]["code"], "missing_frame");
    assert_eq!(
        mismatch["failure"]["path"],
        "definition.protocol.expectedFrames[0]"
    );

    let mut unexpected_option = definition;
    unexpected_option["protocol"]["framing"]["entry"] = json!("fixture-code.mjs");
    write_json(path, "unrecognized-rule.json", &unexpected_option);
    let rejected = result(
        &cli(
            path,
            &[
                "create",
                "--capture",
                "封存录制",
                "--definition",
                "unrecognized-rule.json",
                "--out",
                "invalid.json",
            ],
        )
        .await,
        2,
    );
    assert_eq!(rejected["error"]["code"], "INVALID_ARGUMENT");
    assert!(!path.join("invalid.json").exists());
}
