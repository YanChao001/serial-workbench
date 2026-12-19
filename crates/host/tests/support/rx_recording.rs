use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::{
    CaptureEntry, CaptureWatermarks, RawPayload, ReplayMode, ReplayRecord, Target,
};
use serial_workbench_host::capture::{replay::ReplayReader, verify::verify_directory};
use sha2::{Digest as _, Sha256};
use std::path::PathBuf;

// 从封存目录独立回放，核对单会话的 RX 字节与四项写入水位。
pub(super) async fn verify(
    path: PathBuf,
    target: &Target,
    watermarks: &CaptureWatermarks,
) -> (u64, u64, String) {
    verify_with(path, target, watermarks, (), |_, _| {}).await.0
}

pub(super) async fn verify_with<T: Send + 'static>(
    path: PathBuf,
    target: &Target,
    watermarks: &CaptureWatermarks,
    mut state: T,
    observe: fn(&mut T, &[u8]),
) -> ((u64, u64, String), T) {
    let session = target.clone();
    let (result, state) = tokio::task::spawn_blocking(move || {
        let result = read_back(path, &session, |bytes| observe(&mut state, bytes));
        (result, state)
    })
    .await
    .unwrap();
    let count = result.0.into();
    assert_eq!(
        watermarks,
        &CaptureWatermarks {
            written: count,
            flushed: count,
            synced: count,
            verified: count
        }
    );
    (result, state)
}

fn read_back(path: PathBuf, target: &Target, mut observe: impl FnMut(&[u8])) -> (u64, u64, String) {
    let verified = verify_directory(&path).unwrap();
    assert!(verified.report.container_complete && verified.report.source_continuous);
    assert!(verified.report.unsettled_operations.is_empty());
    let mut replay = ReplayReader::open(&path, ReplayMode::Fastest).unwrap();
    let (mut count, mut bytes) = (0u64, 0u64);
    let mut digest = Sha256::new();
    loop {
        let page = replay.read(100, 0).unwrap();
        assert!(!page.records.is_empty() || page.at_end);
        for item in page.records {
            let ReplayRecord::Inline { record, .. } = item else {
                panic!("Expected short inline records")
            };
            count += 1;
            assert_eq!(record.record_ordinal.get(), count);
            let CaptureEntry::Event(event) = record.entry else {
                panic!("Unexpected non-source record")
            };
            assert_eq!(event.host_id, target.host_id);
            assert_eq!(event.session_id, target.id);
            assert_eq!(Some(event.session_epoch), target.session_epoch);
            let RawPayload::Rx(rx) = event.payload else {
                panic!("Expected only RX events")
            };
            let chunk = STANDARD.decode(rx.bytes_base64.as_str()).unwrap();
            assert_eq!(rx.byte_start.get(), bytes);
            bytes += chunk.len() as u64;
            assert_eq!(rx.byte_end.get(), bytes);
            observe(&chunk);
            digest.update(chunk);
        }
        if page.at_end {
            break;
        }
    }
    assert_eq!(count, verified.report.verified_prefix.get());
    (count, bytes, format!("{:x}", digest.finalize()))
}
