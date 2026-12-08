//! Run the signed formatter through the public file, package and action entry points.
use super::*;
use serial_workbench_host::capture::{
    format::{CaptureSource, fingerprint},
    writer::{CaptureLimits, CaptureWriter},
};
use std::path::Path;

const ACTION: &str = "swb.market.sqlite-log.export";
const RECORDS: u64 = 1200;
const FIRST_SEQ: u64 = 9_007_199_254_740_993;

#[tokio::test]
#[ignore = "Requires the fixed Node runtime and a separately signed SQLite export package"]
async fn signed_sqlite_export_keeps_full_recording_and_replays_the_file_receipt() {
    let fixture = Fixture::connect_with_profile(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
            "workspace.modify".into(),
        ],
        None,
        false,
        support::Profile::isolated("sqlite-log-export-"),
    )
    .await;
    let supplied = std::env::var_os("SWB_TEST_SIGNED_MARKET_SQLITE_LOG").expect("SQLite package");
    let archive = fixture.dir.path().join("market-sqlite-log.zip");
    std::fs::copy(supplied, &archive).unwrap();
    fixture.approve_test_source().await;
    let installed = fixture
        .install_archive(
            &archive,
            json!({"kind":"trusted","source":"test-source","keyId":"test-key"}),
        )
        .await;
    let Some(ActionResult::NodePackageInstalled(installed)) = installed.result else {
        panic!("missing package installation: {installed:?}");
    };
    let mut selector =
        json!({"id":installed.package.id,"archiveSha256":installed.package.archive_sha256});
    let trusted = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            selector.clone(),
            installed.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trusted.result else {
        panic!("missing execution trust: {trusted:?}");
    };
    selector["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            selector,
            trusted.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");

    let source = fixture.dir.path().join("complete capture");
    let destination = fixture.dir.path().join("structured log.sqlite");
    create_source(&source);
    let original = fingerprint(&source).unwrap();
    let capture_ref = register(&fixture, &source, "capture_source").await;
    let target_ref = register(&fixture, &destination, "capture_target").await;
    let capture_target = Target {
        host_id: capture_ref.host_id.clone(),
        id: capture_ref.id.clone(),
        kind: capture_ref.kind.clone(),
        session_id: None,
        session_epoch: None,
    };
    let write_target = Target {
        host_id: target_ref.host_id.clone(),
        id: target_ref.id.clone(),
        kind: target_ref.kind.clone(),
        session_id: None,
        session_epoch: None,
    };

    for (target, permission) in [
        (&capture_target, "content.read"),
        (&write_target, "workspace.modify"),
    ] {
        let granted = fixture.invoke(&fixture.user, fixture.call(&fixture.user, &fixture.target, "auth.authorize",
            json!({"clientId":fixture.client.attachment().client_id,"targets":[target],"permissions":[permission]}),
        )).await;
        let granted = fixture.wait(&fixture.user, &granted.operation_id).await;
        assert_eq!(granted.state, OperationState::Succeeded, "{granted:?}");
    }

    let caller = &fixture.client;
    let invocation = fixture.call(
        caller,
        &capture_target,
        ACTION,
        json!({"captureRef":capture_ref,"targetRef":target_ref}),
    );
    let accepted = fixture.invoke(caller, invocation.clone()).await;
    let completed = fixture
        .wait_with_budget(caller, &accepted.operation_id, Duration::from_secs(60))
        .await;
    assert_eq!(completed.state, OperationState::Succeeded, "{completed:?}");
    let Some(ActionResult::Reference(output)) = &completed.result else {
        panic!("missing published file receipt");
    };
    assert_eq!(output.result_ref.kind.as_str(), "file");
    let replay = fixture.invoke(caller, invocation).await;
    assert_eq!(replay, completed);
    assert_eq!(fingerprint(&source).unwrap(), original);
    let database_bytes = std::fs::metadata(&destination).unwrap().len();
    assert!(database_bytes > 1_048_576);
    let db = rusqlite::Connection::open_with_flags(
        &destination,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    assert_eq!(
        db.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))
            .unwrap(),
        "ok"
    );
    let metadata = db
        .query_row("SELECT record_count, fingerprint FROM capture", [], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .unwrap();
    let sqlite_record_count = i64::try_from(RECORDS).unwrap();
    assert_eq!(metadata, (sqlite_record_count, original.to_string()));
    let first = db.query_row("SELECT event_seq, length(payload), hex(substr(payload,1,2)), recorder_mono_ns FROM records WHERE ordinal=1", [], |row| {
        Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?,row.get::<_,String>(2)?,row.get::<_,String>(3)?))
    }).unwrap();
    assert_eq!(
        first,
        (FIRST_SEQ.to_string(), 150_000, "0301".into(), "0".into())
    );
    let last_seq = db
        .query_row(
            "SELECT event_seq FROM records WHERE ordinal=?1",
            [sqlite_record_count],
            |row| row.get::<_, String>(0),
        )
        .unwrap();
    assert_eq!(last_seq, (FIRST_SEQ + RECORDS - 1).to_string());
    drop(db);
    let unchanged = std::fs::read(&destination).unwrap();
    let retry = fixture.call(
        caller,
        &capture_target,
        ACTION,
        json!({"captureRef":capture_ref,"targetRef":target_ref}),
    );
    let conflict = match caller.request(RpcRequest::Invoke(retry)).await.unwrap() {
        RpcReply::Failure { error, .. } => error,
        RpcReply::Success { result, .. } => {
            let RpcResult::Operation(accepted) = *result else {
                panic!("retry operation")
            };
            fixture
                .wait(caller, &accepted.operation.operation_id)
                .await
                .error
                .expect("must not replace output")
        }
    };
    assert!(
        matches!(conflict.code.as_str(), "TARGET_EXISTS" | "SOURCE_CHANGED"),
        "{conflict:?}"
    );
    assert_eq!(std::fs::read(&destination).unwrap(), unchanged);
    assert_eq!(
        std::fs::read_dir(fixture.dir.path().join("host-v0/capture-export"))
            .unwrap()
            .count(),
        0
    );
    let _profile = fixture.finish().await;
    println!(
        "sqlite_log_receipt={}",
        json!({
            "archiveSha256": installed.package.archive_sha256,
            "captureFingerprint": original,
            "records": RECORDS,
            "databaseBytes": database_bytes,
            "firstRawEventSeq": FIRST_SEQ.to_string(),
            "receiptReplayed": true,
            "existingOutputPreserved": true,
            "privateStagingEmpty": true,
        })
    );
}

async fn register(fixture: &Fixture, path: &Path, purpose: &str) -> ObjectRef {
    let accepted = fixture
        .invoke(
            &fixture.user,
            fixture.call(
                &fixture.user,
                &fixture.target,
                "file.register",
                json!({"path":path,"purpose":purpose}),
            ),
        )
        .await;
    let registered = fixture.wait(&fixture.user, &accepted.operation_id).await;
    let Some(ActionResult::FileMetadata(metadata)) = registered.result else {
        panic!("missing registered file: {registered:?}");
    };
    metadata.file_ref
}

fn create_source(path: &Path) {
    let precision = TimePrecision {
        source: TimeSource::HostRead,
        resolution_ns: 1.into(),
        sync_method: "none".into(),
        offset_estimate_ns: None,
        offset_error_ns: None,
        rtt_ns: None,
    };
    let source = CaptureSource {
        device_id: None,
        host_id: id("device-host"),
        instance_epoch: 2.into(),
        session_id: id("capture-session"),
        session_epoch: 3.into(),
        configuration_digest: Digest::try_from("42".repeat(32).as_str()).unwrap(),
        configuration: SerialConfiguration::default(),
        time_precision: precision.clone(),
    };
    let mut writer = CaptureWriter::create(path, vec![source], CaptureLimits::default()).unwrap();
    let mut byte_start = 0;
    for index in 0..RECORDS {
        let bytes = if index == 0 {
            let mut bytes = vec![0; 150_000];
            bytes[..2].copy_from_slice(&[3, 1]);
            bytes
        } else {
            vec![index as u8; 1024]
        };
        let byte_end = byte_start + bytes.len() as u64;
        let event = serde_json::from_value(json!({
            "hostId":"device-host","instanceEpoch":"2","sessionId":"capture-session","sessionEpoch":"3",
            "eventSeq":(FIRST_SEQ + index).to_string(),"configurationRevision":"1",
            "time":{"clockId":"capture-clock","sourceMonoNs":index.to_string(),"receivedWallTime":"2026-12-07T00:00:00Z","precision":precision},
            "kind":"rx","payload":{"bytesBase64":STANDARD.encode(bytes),"byteStart":byte_start.to_string(),"byteEnd":byte_end.to_string()}
        })).unwrap();
        writer
            .push(CaptureEntry::Event(Box::new(event)), index + 1)
            .unwrap();
        byte_start = byte_end;
    }
    writer.finish().unwrap();
}
