//! Local, explicitly selected files for the bundled offline fixture executor.
use crate::{
    blocking,
    error::{ErrorCode, NativeError, NativeResult, bounded_text},
    host_bridge::DesktopHostBridge,
};
use serde::{Deserialize, Serialize};
use serial_workbench_core::{Digest, HostError, HostResult, RpcReply, U64};
use specta::Type;
use std::{
    ffi::OsString,
    io::Write,
    path::{Path, PathBuf},
    process::{ExitStatus, Stdio},
    time::Duration,
};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::{io::AsyncReadExt, process::Command, sync::Semaphore, time::timeout};

const MAX_DEFINITION_BYTES: usize = 4 * 1024 * 1024;
const MAX_RECEIPT_BYTES: u64 = 64 * 1024;
const DEADLINE: Duration = Duration::from_secs(50);
static JOB: Semaphore = Semaphore::const_new(1);

#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum OfflineFixtureIntent {
    Create { definition: String },
    Run,
    Export,
}

#[derive(Debug, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum OfflineFixtureOutcome {
    Created { name: String, receipt: FixtureSaved },
    Exported { name: String, receipt: FixtureSaved },
    Run { name: String, receipt: FixtureRun },
}

#[derive(Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FixtureSaved {
    schema_version: u8,
    engine_version: u8,
    source_sha256: Digest,
    record_count: u32,
    #[serde(default)]
    parser_pins: Option<FixtureParserPins>,
}

#[derive(Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FixtureRun {
    schema_version: u8,
    engine_version: u8,
    source_sha256: Digest,
    seed: U64,
    completed_turns: u32,
    compared_response_records: u32,
    virtual_time_ns: U64,
    ok: bool,
    #[serde(default)]
    failure: Option<FixtureFailure>,
    #[serde(default)]
    compared_frames: Option<u32>,
    #[serde(default)]
    parser_pins: Option<FixtureParserPins>,
}

#[derive(Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FixtureFailure {
    code: String,
    path: String,
    #[serde(default)]
    record_ordinal: Option<U64>,
    #[serde(default)]
    request_byte_offset: Option<u32>,
}

#[derive(Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FixtureParserPins {
    node_version: String,
    framing: FixtureParserPin,
    #[serde(default)]
    fields: Option<FixtureParserPin>,
}

#[derive(Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FixtureParserPin {
    id: String,
    version: String,
    archive_sha256: Digest,
}

#[derive(Clone, Copy)]
enum Mode {
    Create,
    Export,
    Run,
}

impl Mode {
    fn argument(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Export => "export",
            Self::Run => "run",
        }
    }
}

struct SelectedJob {
    mode: Mode,
    arguments: Vec<OsString>,
    name: String,
    // Keep the private input alive until the child has actually finished.
    _definition: Option<tempfile::NamedTempFile>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn offline_fixture(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, DesktopHostBridge>,
    intent: OfflineFixtureIntent,
) -> HostResult<Option<OfflineFixtureOutcome>> {
    let instance = state.bind_window(&window)?;
    if let OfflineFixtureIntent::Create { definition } = &intent {
        bounded_text(definition, MAX_DEFINITION_BYTES, "Fixture definition")
            .map_err(picker_error)?;
    }
    let _slot = JOB
        .try_acquire()
        .map_err(|_| HostError::new("HOST_BUSY", "An offline fixture job is already active"))?;
    let parent = window.clone();
    let Some(job) = blocking::run(move || select_job(app, parent, intent))
        .await
        .map_err(picker_error)?
    else {
        return Ok(None);
    };
    if state.bind_window(&window)? != instance {
        return Err(HostError::new("EPOCH_MISMATCH", "Window instance changed"));
    }
    let executable = fixture_executable()?;
    execute_job(&executable, job).await.map(Some)
}

fn fixture_executable() -> HostResult<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("SWB_DEV_EXPECTED_HOST_EXECUTABLE") {
        let path = PathBuf::from(path);
        if !path.is_absolute() || !path.is_file() {
            return Err(HostError::new(
                "HOST_START_FAILED",
                "Development fixture executor is unavailable",
            ));
        }
        return Ok(path);
    }
    serial_workbench_client::adjacent_host_executable()
}

fn select_job(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    intent: OfflineFixtureIntent,
) -> NativeResult<Option<SelectedJob>> {
    let dialog = app.dialog().file().set_parent(&window);
    let (mode, source, definition) = match intent {
        OfflineFixtureIntent::Create { definition } => (
            Mode::Create,
            dialog.blocking_pick_folder(),
            Some(definition),
        ),
        OfflineFixtureIntent::Run => (
            Mode::Run,
            dialog.add_filter("JSON", &["json"]).blocking_pick_file(),
            None,
        ),
        OfflineFixtureIntent::Export => (
            Mode::Export,
            dialog.add_filter("JSON", &["json"]).blocking_pick_file(),
            None,
        ),
    };
    let Some(source) = absolute_selection(source)? else {
        return Ok(None);
    };
    let target = if matches!(mode, Mode::Run) {
        None
    } else {
        let default_name = if matches!(mode, Mode::Create) {
            "offline-fixture.json"
        } else {
            "offline-fixture-copy.json"
        };
        let target = app
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("JSON", &["json"])
            .set_file_name(default_name)
            .blocking_save_file();
        let Some(target) = absolute_selection(target)? else {
            return Ok(None);
        };
        Some(target)
    };
    prepare_job(mode, source, target, definition).map(Some)
}

fn absolute_selection(path: Option<FilePath>) -> NativeResult<Option<PathBuf>> {
    path.map(|path| {
        path.into_path()
            .ok()
            .filter(|path| path.is_absolute())
            .ok_or_else(|| {
                NativeError::new(
                    ErrorCode::InvalidArgument,
                    "Select a local fixture file or folder",
                )
            })
    })
    .transpose()
}

fn prepare_job(
    mode: Mode,
    source: PathBuf,
    target: Option<PathBuf>,
    definition: Option<String>,
) -> NativeResult<SelectedJob> {
    let name = target
        .as_deref()
        .unwrap_or(&source)
        .file_name()
        .ok_or_else(|| {
            NativeError::new(
                ErrorCode::InvalidArgument,
                "A fixture file name is required",
            )
        })?
        .to_string_lossy()
        .into_owned();
    let mut arguments = vec![
        "--offline-fixture".into(),
        mode.argument().into(),
        source.into(),
    ];
    let input = definition
        .map(|value| {
            let mut file = tempfile::NamedTempFile::new().map_err(input_file)?;
            file.write_all(value.as_bytes()).map_err(input_file)?;
            arguments.push(file.path().as_os_str().to_owned());
            Ok::<_, NativeError>(file)
        })
        .transpose()?;
    if let Some(target) = target {
        arguments.push(target.into());
    }
    Ok(SelectedJob {
        mode,
        arguments,
        name,
        _definition: input,
    })
}

async fn execute_job(executable: &Path, job: SelectedJob) -> HostResult<OfflineFixtureOutcome> {
    let mut command = Command::new(executable);
    #[cfg(windows)]
    command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    command
        .args(&job.arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(|_| {
        HostError::new(
            "HOST_START_FAILED",
            "Cannot start the bundled offline fixture executor",
        )
    })?;
    let mut stdout = child
        .stdout
        .take()
        .expect("configured stdout pipe")
        .take(MAX_RECEIPT_BYTES + 1);
    let mut bytes = Vec::new();
    let result = timeout(DEADLINE, async {
        stdout
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| invalid_response())?;
        if bytes.len() as u64 > MAX_RECEIPT_BYTES {
            return Err(invalid_response());
        }
        child.wait().await.map_err(|_| invalid_response())
    })
    .await;
    match result {
        Ok(Ok(status)) => decode_outcome(job.mode, job.name, status, &bytes),
        other => {
            let _ = child.start_kill();
            child.wait().await.map_err(|_| invalid_response())?;
            match other {
                Ok(Err(error)) => Err(error),
                Err(_) => Err(HostError::new(
                    "FIXTURE_TIME_LIMIT",
                    "The offline fixture deadline elapsed",
                )),
                Ok(Ok(_)) => unreachable!(),
            }
        }
    }
}

fn decode_outcome(
    mode: Mode,
    name: String,
    status: ExitStatus,
    bytes: &[u8],
) -> HostResult<OfflineFixtureOutcome> {
    if !status.success()
        && let Ok(RpcReply::Failure { error, .. }) = serde_json::from_slice(bytes)
    {
        return Err(error);
    }
    if matches!(mode, Mode::Run) && matches!(status.code(), Some(0 | 1)) {
        let receipt: FixtureRun = serde_json::from_slice(bytes).map_err(|_| invalid_response())?;
        if receipt.ok != status.success() || receipt.ok == receipt.failure.is_some() {
            return Err(invalid_response());
        }
        verify_identity(
            receipt.schema_version,
            receipt.engine_version,
            receipt.parser_pins.is_some(),
        )?;
        return Ok(OfflineFixtureOutcome::Run { name, receipt });
    }
    if !status.success() {
        return Err(invalid_response());
    }
    let receipt: FixtureSaved = serde_json::from_slice(bytes).map_err(|_| invalid_response())?;
    verify_identity(
        receipt.schema_version,
        receipt.engine_version,
        receipt.parser_pins.is_some(),
    )?;
    Ok(match mode {
        Mode::Create => OfflineFixtureOutcome::Created { name, receipt },
        Mode::Export => OfflineFixtureOutcome::Exported { name, receipt },
        Mode::Run => unreachable!(),
    })
}

fn verify_identity(schema: u8, engine: u8, pinned: bool) -> HostResult<()> {
    if schema != 1 || !matches!((engine, pinned), (1, false) | (2, true)) {
        return Err(invalid_response());
    }
    Ok(())
}

fn invalid_response() -> HostError {
    HostError::new(
        "FIXTURE_WORKER_FAILED",
        "The offline fixture executor returned an invalid receipt",
    )
}

fn input_file(_: std::io::Error) -> NativeError {
    NativeError::new(ErrorCode::StorageIo, "Cannot stage the fixture definition")
}

fn picker_error(error: NativeError) -> HostError {
    let code = match error.code {
        ErrorCode::InputTooLong => "INPUT_TOO_LONG",
        ErrorCode::NativeBusy => "HOST_BUSY",
        ErrorCode::StorageIo => "STORAGE_IO",
        _ => "INVALID_ARGUMENT",
    };
    HostError::new(code, error.message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use serial_workbench_core::{CaptureEntry, SerialConfiguration};
    use serial_workbench_host::capture::{
        format::CaptureSource,
        writer::{CaptureLimits, CaptureWriter},
    };

    fn seal(path: &Path) {
        let source: CaptureSource = serde_json::from_value(json!({
            "hostId":"fixture-host", "instanceEpoch":"1", "sessionId":"fixture-session",
            "sessionEpoch":"1", "configurationDigest":"0".repeat(64),
            "configuration":SerialConfiguration::default(),
            "timePrecision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"},
        }))
        .unwrap();
        let mut writer =
            CaptureWriter::create(path, vec![source], CaptureLimits::default()).unwrap();
        let payloads = [
            (
                "tx_intent",
                json!({"operationId":"send", "byteStart":"0","byteEnd":"3","bytesBase64":"AQID"}),
            ),
            (
                "tx",
                json!({"operationId":"send", "sessionId":"fixture-session","sessionEpoch":"1",
                "outcome":"accepted", "byteStart":"0","byteEnd":"3","bytesBase64":"AQID",
                "acceptedRanges":[{"start":"0","end":"3"}],"unknownRanges":[],"peerAcknowledged":false}),
            ),
            (
                "rx",
                json!({"byteStart":"0","byteEnd":"3","bytesBase64":"T0sK"}),
            ),
        ];
        for (index, (kind, payload)) in payloads.into_iter().enumerate() {
            let seq = index as u64 + 1;
            let value = serde_json::from_value(json!({
                "hostId":"fixture-host","instanceEpoch":"1","sessionId":"fixture-session","sessionEpoch":"1",
                "eventSeq":seq.to_string(),"configurationRevision":"1",
                "time":{"clockId":"fixed","sourceMonoNs":seq.to_string(),"receivedWallTime":"2026-12-01T08:00:00Z",
                    "precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},
                "kind":kind,"payload":payload,
            })).unwrap();
            writer.push(CaptureEntry::Event(value), seq).unwrap();
        }
        writer.finish().unwrap();
    }

    #[tokio::test]
    #[ignore = "Requires a staged same-candidate Host and verified bundled Node resource directory"]
    async fn offline_fixture_native_worker_creates_exports_and_reports_failures() {
        let executable =
            PathBuf::from(std::env::var_os("SWB_TEST_FIXTURE_HOST_BIN").expect("Staged Host"));
        let parent = std::env::temp_dir().canonicalize().unwrap();
        let temp = tempfile::tempdir_in(parent).unwrap();
        let capture = temp.path().join("示例录制");
        let fixture = temp.path().join("示例夹具.json");
        let copy = temp.path().join("副本.json");
        seal(&capture);
        let definition = json!({
            "schemaVersion":1,"virtualPort":"recorded","clock":{"startNs":"1000","tickNs":"5"},
            "seed":"42","preambleBase64":[],
            "turns":[{"requestBase64":"AQID","responsesBase64":["T0sK"]}],
            "protocol":{"framing":{"delimiterBase64":"Cg=="},"expectedFrames":[{"bytesBase64":"T0sK"}]},
        });
        let created = execute_job(
            &executable,
            prepare_job(
                Mode::Create,
                capture,
                Some(fixture.clone()),
                Some(definition.to_string()),
            )
            .unwrap(),
        )
        .await
        .unwrap();
        let OfflineFixtureOutcome::Created { name, receipt } = created else {
            panic!("Creation receipt");
        };
        assert_eq!(name, "示例夹具.json");
        assert_eq!(receipt.engine_version, 2);
        assert!(receipt.parser_pins.is_some());

        let exported = execute_job(
            &executable,
            prepare_job(Mode::Export, fixture.clone(), Some(copy.clone()), None).unwrap(),
        )
        .await
        .unwrap();
        let OfflineFixtureOutcome::Exported {
            name,
            receipt: export,
        } = exported
        else {
            panic!("Export receipt");
        };
        assert_eq!(name, "副本.json");
        assert_eq!(receipt.source_sha256, export.source_sha256);
        let original = std::fs::read(&fixture).unwrap();
        assert_eq!(original, std::fs::read(&copy).unwrap());
        let conflict = execute_job(
            &executable,
            prepare_job(Mode::Export, fixture.clone(), Some(copy.clone()), None).unwrap(),
        )
        .await
        .unwrap_err();
        assert_eq!(conflict.code, "REQUEST_CONFLICT");
        assert_eq!(original, std::fs::read(&copy).unwrap());

        let run = execute_job(
            &executable,
            prepare_job(Mode::Run, copy.clone(), None, None).unwrap(),
        )
        .await
        .unwrap();
        let OfflineFixtureOutcome::Run { receipt, .. } = run else {
            panic!("Run receipt");
        };
        assert!(receipt.ok);
        assert_eq!(receipt.compared_frames, Some(1));
        let mut modified: Value = serde_json::from_slice(&original).unwrap();
        modified["definition"]["protocol"]["expectedFrames"][0]["bytesBase64"] = json!("TksK");
        std::fs::write(&copy, modified.to_string()).unwrap();
        let failed = execute_job(
            &executable,
            prepare_job(Mode::Run, copy, None, None).unwrap(),
        )
        .await
        .unwrap();
        let OfflineFixtureOutcome::Run { receipt, .. } = failed else {
            panic!("Assertion report");
        };
        assert!(!receipt.ok);
        let failure = receipt.failure.unwrap();
        assert_eq!(failure.record_ordinal, Some(3.into()));
        assert_eq!(
            failure.path,
            "definition.protocol.expectedFrames[0].bytesBase64"
        );
    }
}
