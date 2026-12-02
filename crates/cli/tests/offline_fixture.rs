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
    let mut command = Command::new(env!("CARGO_BIN_EXE_serial-workbench-cli"));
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
