mod support;
use serial_workbench_core::*;
use serial_workbench_host::files::FileService;
use std::sync::Arc;
use support::{Gate, Harness, WriteStep, id};

fn source(h: &Harness, bytes: &[u8]) -> ObjectRef {
    let path = h.dir.path().join("source.bin");
    std::fs::write(&path, bytes).unwrap();
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap())
        .register(
            RegisterFileParams {
                path: path.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &operator,
        )
        .unwrap()
}
fn params(reference: &ObjectRef) -> serde_json::Value {
    serde_json::json!({
        "sourceRef":reference,"offset":"0","length":"5","chunkBytes":"2",
        "bytesPerSecond":"1000000","interChunkMs":"0","writeWaitMs":"1000"
    })
}

fn receipts(h: &Harness, reference: &ObjectRef) -> FileTransferReceiptsResult {
    FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap())
        .read_receipts(
            FileTransferReceiptsParams {
                receipts_ref: reference.clone(),
                start_ordinal: 0.into(),
                max_receipts: 256.into(),
                max_bytes: 50000.into(),
            },
            &h.actor,
        )
        .unwrap()
}

fn paste(h: &Harness, target: &Target) -> Call {
    let mut call = h.call(
        target,
        "transfer.paste",
        serde_json::json!({
            "bytesBase64":"AQIDBAU=", "chunkBytes":"2", "bytesPerSecond":"4",
            "interChunkMs":"700", "writeWaitMs":"1000"
        }),
    );
    call.execution_mode = Some(ExecutionMode::Independent);
    call
}

#[tokio::test]
async fn paste_holds_the_session_through_pacing_and_records_ordered_chunks() {
    let h = Harness::new().await;
    let target = h.open("paste-paced").await;
    let operation = h.invoke(paste(&h, &target)).await;
    support::until(|| h.write_count() == 1).await;
    let ordinary = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"CQ==","writeWaitMs":"1000"}),
        ))
        .await;
    assert_eq!(h.write_count(), 1);
    assert_eq!(h.clock.mono_ns(), 0);

    for expected in [2, 4] {
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while h.write_count() < expected {
                h.clock.advance_ms(10);
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        })
        .await
        .unwrap();
    }
    assert!(h.clock.mono_ns() >= 1_400_000_000);
    let done = h.wait(&operation.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded);
    assert_eq!(
        h.wait(&ordinary.operation_id).await.state,
        OperationState::Succeeded
    );
    let Some(ActionResult::FileTransfer(result)) = done.result else {
        panic!("paste result");
    };
    assert_eq!(result.accepted, 5.into());
    assert_eq!(result.unknown, 0.into());
    let metrics = h.host.devices().metrics(&target).unwrap();
    assert_eq!(metrics.tx_accepted_bytes, 6.into());
    assert_eq!(metrics.tx_unknown_bytes, 0.into());
    let page = receipts(&h, &result.receipts_ref);
    assert!(page.sealed);
    assert_eq!(page.count, 3.into());
    assert_eq!(
        page.receipts
            .iter()
            .map(|chunk| (
                chunk.source_offset.get(),
                chunk.receipt.operation_id.clone()
            ))
            .collect::<Vec<_>>(),
        [0, 2, 4].map(|offset| (offset, operation.operation_id.clone())),
    );
    assert_eq!(
        h.probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .map(|write| write.1.clone())
            .collect::<Vec<_>>(),
        vec![vec![1, 2], vec![3, 4], vec![5], vec![9]],
    );
    h.host.shutdown().await.unwrap();
}

fn utf8_paste(h: &Harness, target: &Target, encoded: &str, chunk: &str) -> Call {
    let mut call = h.call(
        target,
        "transfer.paste",
        serde_json::json!({
            "bytesBase64":encoded, "utf8Characters":true, "chunkBytes":chunk,
            "bytesPerSecond":"4096", "interChunkMs":"200", "writeWaitMs":"1000"
        }),
    );
    call.execution_mode = Some(ExecutionMode::Independent);
    call
}

async fn advance_paste_until_writes(h: &Harness, earliest_ms: &[u64]) {
    support::until(|| h.write_count() == 1).await;
    assert_eq!(h.clock.mono_ns(), 0);
    for (index, &earliest) in earliest_ms.iter().enumerate() {
        support::until(|| {
            if h.write_count() >= index + 2 {
                return true;
            }
            h.clock.advance_ms(10);
            false
        })
        .await;
        assert!(h.clock.mono_ns() >= earliest * 1_000_000);
    }
}

fn line_paste(h: &Harness, target: &Target, text: &str, characters: bool, line_ms: u64) -> Call {
    use base64::Engine as _;
    let mut call = h.call(
        target,
        "transfer.paste",
        serde_json::json!({
            "bytesBase64":base64::engine::general_purpose::STANDARD.encode(text),
            "utf8Characters":characters, "chunkBytes":"4", "bytesPerSecond":"4096",
            "interChunkMs":"100", "interLineMs":line_ms.to_string(), "writeWaitMs":"1000"
        }),
    );
    call.execution_mode = Some(ExecutionMode::Independent);
    call
}

#[tokio::test]
async fn line_paste_handles_mixed_endings_without_waiting_after_the_final_line() {
    let h = Harness::new().await;
    let target = h.open("paste-lines").await;
    let text = "中\rA\nB\r\n末\n";
    let op = h.invoke(line_paste(&h, &target, text, false, 300)).await;
    advance_paste_until_writes(&h, &[300, 600, 900]).await;
    // Leave the clock frozen after the last newline.
    let done = h.wait(&op.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded);
    let Some(ActionResult::FileTransfer(result)) = done.result else {
        panic!("paste result");
    };
    assert_eq!(result.accepted.get(), text.len() as u64);
    assert_eq!(
        h.probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .map(|write| write.1.clone())
            .collect::<Vec<_>>(),
        ["中\r", "A\n", "B\r\n", "末\n"].map(|s| s.as_bytes().to_vec())
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn line_paste_cancels_between_lines_with_character_pacing_enabled() {
    let h = Harness::new().await;
    let target = h.open("paste-line-cancel").await;
    let op = h
        .invoke(line_paste(&h, &target, "中\r\n末", true, 300))
        .await;
    advance_paste_until_writes(&h, &[100, 200]).await;
    h.wait_for_operation(&h.actor, &op.operation_id, |operation| {
        matches!(&operation.result, Some(ActionResult::FileTransfer(r))
            if r.accepted.get() == 5 && r.unknown.get() == 0)
    })
    .await;
    assert_eq!(h.cancel(&op).await.state, OperationState::Succeeded);
    let done = h.wait(&op.operation_id).await;
    assert_eq!(done.state, OperationState::Cancelled);
    let Some(ActionResult::FileTransfer(result)) = done.result else {
        panic!("cancelled paste receipt");
    };
    assert_eq!(result.requested.get(), 8);
    assert_eq!(result.accepted.get(), 5);
    assert_eq!(result.unknown.get(), 0);
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 3);
}

#[tokio::test]
async fn utf8_paste_paces_each_scalar_and_keeps_byte_offsets() {
    let h = Harness::new().await;
    let target = h.open("paste-utf8").await;
    let operation = h.invoke(utf8_paste(&h, &target, "QeS4rfCfmIA=", "4")).await;
    advance_paste_until_writes(&h, &[200, 400]).await;
    let done = h.wait(&operation.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded);
    let Some(ActionResult::FileTransfer(result)) = done.result else {
        panic!("paste result");
    };
    assert_eq!(result.requested, 8.into());
    assert_eq!(result.accepted, 8.into());
    assert_eq!(result.unknown, 0.into());
    let page = receipts(&h, &result.receipts_ref);
    assert!(page.sealed);
    assert_eq!(
        page.receipts
            .iter()
            .map(|chunk| (
                chunk.source_offset.get(),
                chunk.receipt.byte_start.get(),
                chunk.receipt.byte_end.get(),
            ))
            .collect::<Vec<_>>(),
        [(0, 0, 1), (1, 1, 4), (4, 4, 8)]
    );
    assert_eq!(
        h.probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .map(|write| write.1.clone())
            .collect::<Vec<_>>(),
        ["A", "中", "😀"].map(|s| s.as_bytes().to_vec())
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn utf8_paste_rejects_invalid_tail_or_oversized_scalar_before_writing_prefix() {
    let h = Harness::new().await;
    let target = h.open("paste-utf8-invalid").await;
    // Both inputs begin with valid ASCII, followed by 0xff or a later four-byte scalar.
    for (encoded, chunk) in [("Qf8=", "4"), ("QeS4rfCfmIA=", "3")] {
        let call = utf8_paste(&h, &target, encoded, chunk);
        assert_eq!(
            h.host.invoke(&h.actor, call).await.unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    }
    assert_eq!(h.write_count(), 0);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn paste_cancellation_ends_pacing_without_sending_the_tail() {
    let h = Harness::new().await;
    let target = h.open("paste-cancel").await;
    let operation = h.invoke(paste(&h, &target)).await;
    support::until(|| h.write_count() == 1).await;
    h.cancel(&operation).await;
    let done = h.wait(&operation.operation_id).await;
    assert_eq!(done.state, OperationState::Cancelled);
    let Some(ActionResult::FileTransfer(result)) = done.result else {
        panic!("paste result");
    };
    assert_eq!(result.requested, 5.into());
    assert_eq!(result.accepted, 2.into());
    assert_eq!(result.unknown, 0.into());
    let page = receipts(&h, &result.receipts_ref);
    assert!(page.sealed);
    assert_eq!(page.count, 1.into());
    assert_eq!(h.clock.mono_ns(), 0);
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 1);
}

#[tokio::test]
async fn configuration_gate_blocks_file_transfer_across_clients_until_confirmed() {
    let h = Harness::new().await;
    let target = h.open("file-config").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let operator = h.new_actor("configure-client");
    let configure = |revision: u64| {
        let mut call = h.call_as(
            &operator,
            &target,
            "session.configure",
            serde_json::json!({"requested": SerialConfiguration {
                parity: Parity::Even,
                ..Default::default()
            }}),
        );
        call.expected_revision = Some(revision.into());
        call
    };
    let transfer = || {
        let mut data = params(&reference);
        data["chunkBytes"] = serde_json::json!("5");
        let mut call = h.call(&target, "transfer.file", data);
        call.execution_mode = Some(ExecutionMode::Independent);
        call
    };
    h.probe
        .partial_configuration
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let change = h.host.invoke(&operator, configure(1)).await.unwrap();
    let partial = h.wait_as(&operator, &change.operation_id).await;
    let Some(ActionResult::Configuration(receipt)) = partial.result else {
        panic!("missing partial configuration receipt");
    };
    assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
    let before = h.host.devices().snapshot(&target).await.unwrap();
    let attempt = h.invoke(transfer()).await;
    let blocked = h.wait(&attempt.operation_id).await;
    assert_eq!(
        h.write_count(),
        0,
        "file TX reached backend before configuration confirmation"
    );
    assert_eq!(blocked.error.unwrap().code, "CONFIGURATION_PENDING");
    let after = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.lease, before.lease);

    h.probe
        .partial_configuration
        .store(false, std::sync::atomic::Ordering::SeqCst);
    let change = h
        .host
        .invoke(&operator, configure(receipt.revision.get()))
        .await
        .unwrap();
    let confirmed = h.wait_as(&operator, &change.operation_id).await;
    assert!(
        matches!(confirmed.result, Some(ActionResult::Configuration(v)) if v.tx_gate == TxGate::Ready)
    );
    let retry = h.invoke(transfer()).await;
    assert_eq!(
        h.wait(&retry.operation_id).await.state,
        OperationState::Succeeded
    );
    assert_eq!(h.write_count(), 1);
    assert_eq!(h.probe.writes.lock().unwrap()[0].1, [1, 2, 3, 4, 5]);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn file_transfer_preserves_partial_and_cancel() {
    let mut h = Harness::new().await;
    let gate = Arc::new(Gate::default());
    let received = Arc::new(std::sync::Mutex::new(Vec::new()));
    let output = received.clone();
    let second = gate.clone();
    let clock = h.clock.clone();
    h.host = serial_workbench_host::Host::with_runtime(
        h.store.clone(),
        h.auth.clone(),
        h.clock.clone(),
        Arc::new(move |_, config| {
            Ok(Box::new(PrefixReceiver {
                inner: serial_workbench_host::device::virtual_backend::VirtualTransport::new(
                    config.clone(),
                ),
                bytes: output.clone(),
                second: second.clone(),
                clock: clock.clone(),
                calls: 0,
            }))
        }),
    )
    .await
    .unwrap();
    let target = h.open("transfer-partial").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    let operation = h.invoke(call).await;
    gate.entered().await;
    let live = h.store.get(&h.actor, &operation.operation_id).unwrap();
    let Some(ActionResult::FileTransfer(live_result)) = live.result else {
        panic!("live receipt");
    };
    let reader = FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap());
    assert_eq!(live_result.accepted, 2.into());
    assert_eq!(
        reader
            .read_transfer_progress(&live_result.receipts_ref, &h.actor)
            .unwrap()
            .read,
        Some(4.into()),
    );
    h.cancel(&operation).await;
    gate.release();
    let done = h.wait(&operation.operation_id).await;
    let Some(ActionResult::FileTransfer(result)) = done.result.as_ref() else {
        panic!("settled receipt");
    };
    let read = reader
        .read_transfer_progress(&result.receipts_ref, &h.actor)
        .unwrap();
    assert_eq!(read.read, Some(4.into()));
    assert_eq!(read.receipts_ref.revision, Some(1.into()));
    h.host.shutdown().await.unwrap();
    let value = serde_json::to_value(done.result).unwrap();
    assert_eq!(value["kind"], "file_transfer");
    assert_eq!(value["value"]["accepted"], "3");
    assert_eq!(value["value"]["unknown"], "0");
    assert_eq!(value["value"]["peerAcknowledged"], false);
    assert_eq!(done.state, OperationState::Cancelled);
    assert_eq!(received.lock().unwrap().as_slice(), &[1, 2, 3]);
    let progress = done.progress.expect("durable transfer progress");
    assert_eq!(progress.completed, U64::from(3));
    assert_eq!(progress.total, Some(U64::from(5)));
    assert_eq!(progress.unit, "bytes");
}

#[test]
fn transfer_dto_default_and_strict_wire_contract() {
    let reference = serde_json::json!({"hostId":"host","kind":"file","id":"source","revision":"1"});
    let mut value = params(&serde_json::from_value(reference).unwrap());
    value.as_object_mut().unwrap().remove("chunkBytes");
    let parsed: FileTransferParams = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(parsed.chunk_bytes, U64::from(4096));
    value["chunkBytes"] = serde_json::Value::Null;
    assert!(serde_json::from_value::<FileTransferParams>(value.clone()).is_err());
    value["chunkBytes"] = serde_json::json!(2);
    assert!(serde_json::from_value::<FileTransferParams>(value.clone()).is_err());
    value["chunkBytes"] = serde_json::json!("2");
    value["unexpected"] = serde_json::json!("value");
    assert!(serde_json::from_value::<FileTransferParams>(value).is_err());
}

#[tokio::test]
async fn file_transfer_rejects_changed_revision_and_old_epoch_without_writes() {
    let h = Harness::new().await;
    let target = h.open("transfer-revision").await;
    let mut reference = source(&h, &[1, 2, 3, 4, 5]);
    reference.revision = Some(2.into());
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    assert_eq!(
        h.host.invoke(&h.actor, call).await.unwrap_err().code,
        "REVISION_CONFLICT"
    );
    reference.revision = Some(1.into());
    let mut old = target;
    old.session_epoch = Some(old.session_epoch.unwrap().checked_next().unwrap());
    let mut call = h.call(&old, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    assert_eq!(
        h.host.invoke(&h.actor, call).await.unwrap_err().code,
        "EPOCH_MISMATCH"
    );
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 0);
}

#[tokio::test]
async fn file_transfer_is_one_exclusive_owner_while_rx_continues() {
    let h = Harness::new().await;
    let target = h.open("transfer-exclusive").await;
    let payload: Vec<u8> = (0..770).map(|index| (index % 251) as u8).collect();
    let reference = source(&h, &payload);
    let gate = Arc::new(Gate::default());
    h.probe.steps.lock().unwrap().extend([
        WriteStep {
            accepted: 256,
            unknown: false,
            gate: Some(gate.clone()),
            advance_ms: 1,
        },
        WriteStep {
            accepted: 256,
            unknown: false,
            gate: None,
            advance_ms: 1,
        },
        WriteStep {
            accepted: 256,
            unknown: false,
            gate: None,
            advance_ms: 1,
        },
    ]);
    let mut transfer = params(&reference);
    transfer["offset"] = serde_json::json!("1");
    transfer["length"] = serde_json::json!("768");
    transfer["chunkBytes"] = serde_json::json!("256");
    let run_transfer = || {
        let mut call = h.call(&target, "transfer.file", transfer.clone());
        call.execution_mode = Some(ExecutionMode::Independent);
        call
    };
    let operation = h.invoke(run_transfer()).await;
    gate.entered().await;
    h.probe
        .drain_started
        .store(true, std::sync::atomic::Ordering::SeqCst);
    support::until(|| {
        h.probe
            .rx_during_drain
            .load(std::sync::atomic::Ordering::SeqCst)
            > 0
    })
    .await;
    h.probe
        .drain_release
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let ordinary = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"CQ==","writeWaitMs":"1000"}),
        ))
        .await;
    assert_eq!(h.write_count(), 1);
    gate.release();
    let done = h.wait(&operation.operation_id).await;
    let ordinary = h.wait(&ordinary.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded);
    let reader = FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap());
    let edge = |operation: &Operation, ordinal: u64| {
        let Some(ActionResult::FileTransfer(result)) = &operation.result else {
            panic!("Expected sealed file transfer");
        };
        assert_eq!(result.requested, 768.into());
        assert_eq!(result.accepted, result.requested);
        assert_eq!(result.unknown, 0.into());
        let page = reader
            .read_receipts(
                FileTransferReceiptsParams {
                    receipts_ref: result.receipts_ref.clone(),
                    start_ordinal: ordinal.into(),
                    max_receipts: 1.into(),
                    max_bytes: 4096.into(),
                },
                &h.actor,
            )
            .unwrap();
        assert!(page.sealed);
        assert_eq!(page.count, 3.into());
        assert_eq!(page.receipts_ref, result.receipts_ref);
        assert_eq!(page.next_ordinal, (ordinal + 1).into());
        assert_eq!(page.has_more, ordinal == 0);
        assert_eq!(page.receipts.len(), 1);
        let item = page.receipts.into_iter().next().unwrap();
        assert_eq!(item.receipt.operation_id, operation.operation_id);
        assert_eq!(item.receipt.session_epoch, target.session_epoch.unwrap());
        assert_eq!(item.receipt.outcome, TxOutcome::Accepted);
        item
    };
    let first = edge(&done, 0);
    let last = edge(&done, 2);
    assert_eq!(first.source_offset, 1.into());
    assert_eq!(last.source_offset, 513.into());
    let Some(ActionResult::Tx(queued_write)) = ordinary.result else {
        panic!("Expected regular write receipt");
    };
    assert_eq!(first.receipt.byte_end, queued_write.byte_start);
    // This request reserved a byte position while the file held the physical writer.
    assert_eq!(
        last.receipt.byte_end.get() - first.receipt.byte_start.get(),
        769
    );

    h.probe
        .steps
        .lock()
        .unwrap()
        .extend((0..3).map(|_| WriteStep {
            accepted: 256,
            unknown: false,
            gate: None,
            advance_ms: 1,
        }));
    let uncontended = h.invoke(run_transfer()).await;
    let uncontended = h.wait(&uncontended.operation_id).await;
    assert_eq!(uncontended.state, OperationState::Succeeded);
    let first = edge(&uncontended, 0);
    let last = edge(&uncontended, 2);
    assert_eq!(first.receipt.byte_start, 769.into());
    assert_eq!(last.receipt.byte_end, 1537.into());
    h.host.shutdown().await.unwrap();
    let writes = h.probe.writes.lock().unwrap();
    assert_eq!(
        writes.iter().map(|w| w.1.as_slice()).collect::<Vec<_>>(),
        vec![
            &payload[1..257],
            &payload[257..513],
            &payload[513..769],
            &[9],
            &payload[1..257],
            &payload[257..513],
            &payload[513..769],
        ]
    );
}

#[tokio::test]
async fn file_transfer_unknown_chunk_preserves_evidence_and_stops_tail() {
    let h = Harness::new().await;
    let target = h.open("transfer-unknown").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    check_unknown_chunk(h, call).await;
}

#[tokio::test]
async fn paste_unknown_chunk_preserves_evidence_and_stops_tail() {
    let h = Harness::new().await;
    let target = h.open("paste-unknown").await;
    let mut call = paste(&h, &target);
    // 对齐文件传输的分块节拍，单独验证写入结果未知时的停发和结算。
    call.params
        .insert("bytesPerSecond".into(), JsonValue::String("1000000".into()));
    call.params
        .insert("interChunkMs".into(), JsonValue::String("0".into()));
    check_unknown_chunk(h, call).await;
}

async fn check_unknown_chunk(h: Harness, call: Call) {
    let target = call.target.clone();
    h.probe.steps.lock().unwrap().extend([
        WriteStep {
            accepted: 2,
            unknown: false,
            gate: None,
            advance_ms: 1,
        },
        WriteStep {
            accepted: 1,
            unknown: true,
            gate: None,
            advance_ms: 1,
        },
    ]);
    let operation = h.invoke(call).await;
    let done = h.wait(&operation.operation_id).await;
    let value = serde_json::to_value(&done.result).unwrap();
    assert_eq!(done.state, OperationState::Unknown);
    assert_eq!(value["value"]["accepted"], "3");
    assert_eq!(value["value"]["unknown"], "1");
    let metrics = h.host.devices().metrics(&target).unwrap();
    assert_eq!(metrics.tx_accepted_bytes, 3.into());
    assert_eq!(metrics.tx_unknown_bytes, 1.into());
    assert_eq!(metrics.tx_accepted_bytes_per_second, 3.into());
    assert_eq!(h.write_count(), 2);
    let ActionResult::FileTransfer(result) = done.result.as_ref().unwrap() else {
        panic!("transfer evidence")
    };
    let journal = receipts(&h, &result.receipts_ref);
    assert_eq!(journal.count, U64::from(2));
    assert_eq!(journal.receipts.len(), 2);
    assert_eq!(journal.receipts[1].receipt.outcome, TxOutcome::Unknown);
    assert!(!journal.receipts[1].receipt.unknown_ranges.is_empty());
    let report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
    assert!(report.completed, "{report:?}");
    assert!(report.unsettled_operation_ids.is_empty());
    assert!(report.quarantined_sessions.is_empty());
    assert!(report.failures.is_empty());
    assert!(report.evidence_refs.contains(&ObjectRef {
        host_id: done.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: done.operation_id.clone(),
        revision: Some(done.revision),
    }));
    assert!(report.evidence_refs.contains(&result.receipts_ref));
    assert_eq!(h.store.get(&h.actor, &done.operation_id).unwrap(), done);
    assert_eq!(receipts(&h, &result.receipts_ref), journal);
    let session = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(session.state, SessionState::Closed);
    assert_eq!(session.tx_gate, TxGate::ControlUnknown);
    assert_eq!(
        h.probe
            .close_calls
            .load(std::sync::atomic::Ordering::SeqCst),
        1
    );
    assert_eq!(h.probe.closes.load(std::sync::atomic::Ordering::SeqCst), 1);
    assert_eq!(h.write_count(), 2);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn file_change_between_chunks_retains_written_prefix() {
    let h = Harness::new().await;
    let target = h.open("transfer-source-change").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let gate = Arc::new(Gate::default());
    h.probe.steps.lock().unwrap().push_back(WriteStep {
        accepted: 2,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 1,
    });
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    let operation = h.invoke(call).await;
    gate.entered().await;
    std::fs::write(h.dir.path().join("source.bin"), [1, 2, 9, 4, 5]).unwrap();
    gate.release();
    let done = h.wait(&operation.operation_id).await;
    h.host.shutdown().await.unwrap();
    let value = serde_json::to_value(done.result).unwrap();
    assert_eq!(value["value"]["accepted"], "2");
    assert_eq!(value["value"]["unknown"], "0");
    assert_eq!(done.state, OperationState::Failed);
    assert_eq!(h.write_count(), 1);
}

// 独立接收端probe只记录实际接受的字节，不把整个提交payload当作已发送。
struct PrefixReceiver {
    inner: serial_workbench_host::device::virtual_backend::VirtualTransport,
    bytes: Arc<std::sync::Mutex<Vec<u8>>>,
    second: Arc<Gate>,
    clock: Arc<support::ManualClock>,
    calls: usize,
}
impl Transport for PrefixReceiver {
    fn capabilities(&self) -> TransportCapabilities {
        self.inner.capabilities()
    }
    fn read(&mut self, limit: usize, wait: std::time::Duration) -> BackendResult<ReadBlock> {
        self.inner.read(limit, wait)
    }
    fn begin_write(
        &mut self,
        bytes: WritePayload,
        _: std::time::Duration,
        cancelled: Arc<std::sync::atomic::AtomicBool>,
        _: Arc<std::sync::atomic::AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        self.calls += 1;
        let count = if self.calls == 2 { 1 } else { bytes.len() };
        self.bytes
            .lock()
            .unwrap()
            .extend_from_slice(&bytes[..count]);
        self.clock.advance_ms(1);
        Ok(support::pending_write_on_cancel(
            BackendWrite {
                accepted_ranges: vec![ByteRange {
                    start: 0.into(),
                    end: (count as u64).into(),
                }],
                unknown_ranges: vec![],
                error: None,
            },
            (self.calls == 2).then(|| self.second.clone()),
            cancelled,
        ))
    }
    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        self.inner.configure(config)
    }
    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        self.inner.control(command)
    }
    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        self.inner.begin_drain(request)
    }
    fn close(&mut self) -> BackendResult<()> {
        self.inner.close()
    }
}

#[tokio::test]
async fn cancellation_wakes_throttle_without_advancing_monotonic_clock() {
    let h = Harness::new().await;
    let target = h.open("transfer-throttle-cancel").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let mut value = params(&reference);
    value["bytesPerSecond"] = serde_json::json!("1");
    let mut call = h.call(&target, "transfer.file", value);
    call.execution_mode = Some(ExecutionMode::Independent);
    let operation = h.invoke(call).await;
    support::until(|| h.write_count() == 1).await;
    h.cancel(&operation).await;
    let done = h.wait(&operation.operation_id).await;
    h.host.shutdown().await.unwrap();
    let value = serde_json::to_value(done.result).unwrap();
    assert_eq!(done.state, OperationState::Cancelled);
    assert_eq!(value["value"]["accepted"], "2");
    assert_eq!(h.clock.mono_ns(), 0);
    assert_eq!(h.write_count(), 1);
}

#[tokio::test]
async fn transfer_requires_explicit_independent_mode() {
    let h = Harness::new().await;
    let target = h.open("transfer-execution-mode").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    for mode in [None, Some(ExecutionMode::Interactive)] {
        let mut call = h.call(&target, "transfer.file", params(&reference));
        call.execution_mode = mode;
        assert_eq!(
            h.host.invoke(&h.actor, call).await.unwrap_err().code,
            "INVALID_ARGUMENT"
        );
    }
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 0);
}

#[tokio::test]
async fn device_modify_and_file_metadata_do_not_authorize_file_content() {
    let h = Harness::new().await;
    let target = h.open("transfer-content-permission").await;
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let actor = h
        .auth
        .authenticate(&id("metadata-client"), None)
        .unwrap()
        .actor;
    h.auth
        .authorize(
            &operator,
            AuthorizeParams {
                client_id: actor.client_id().clone(),
                permissions: vec!["device.modify".into(), "metadata.read".into()],
                targets: vec![Target {
                    host_id: h.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    id: h.host_id.clone(),
                    session_id: None,
                    session_epoch: None,
                }],
                expires_at: None,
            },
        )
        .unwrap();
    let path = h.dir.path().join("metadata-only.bin");
    std::fs::write(&path, [1, 2, 3, 4, 5]).unwrap();
    let files = FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap());
    let reference = files
        .register(
            RegisterFileParams {
                path: path.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &operator,
        )
        .unwrap();
    assert_eq!(
        files.metadata(&reference, &actor).unwrap().length,
        U64::from(5)
    );
    h.auth.require(&actor, "device.modify", &target).unwrap();
    let mut call = h.call_as(&actor, &target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    assert_eq!(
        h.host.invoke(&actor, call).await.unwrap_err().code,
        "PERMISSION_DENIED"
    );
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 0);
}

#[tokio::test]
async fn receipts_are_bounded_authorized_pages_and_survive_source_changes() {
    use sha2::{Digest as _, Sha256};
    let h = Harness::new().await;
    let target = h.open("transfer-receipt-pages").await;
    let bytes: Vec<u8> = (0..20 * 16384).map(|n| (n % 251) as u8).collect();
    let reference = source(&h, &bytes);
    h.probe
        .steps
        .lock()
        .unwrap()
        .extend((0..20).map(|_| WriteStep {
            accepted: 16384,
            unknown: false,
            gate: None,
            advance_ms: 1,
        }));
    let mut value = params(&reference);
    value["length"] = serde_json::json!(bytes.len().to_string());
    value["chunkBytes"] = serde_json::json!("16384");
    value["bytesPerSecond"] = serde_json::json!("16777216");
    let mut call = h.call(&target, "transfer.file", value);
    call.execution_mode = Some(ExecutionMode::Independent);
    let operation = h.invoke(call).await;
    let done = h.wait(&operation.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded);
    let ActionResult::FileTransfer(result) = done.result.unwrap() else {
        panic!("transfer result")
    };
    assert_eq!(result.accepted, U64::from(bytes.len() as u64));
    assert_eq!(result.receipts_ref.revision, Some(U64::from(1)));
    assert!(!result.peer_acknowledged);
    std::fs::write(h.dir.path().join("source.bin"), [9]).unwrap();
    let reader = h.new_actor("receipt-reader");
    let files = FileService::new(h.store.clone(), h.auth.clone(), h.store.identity().unwrap());
    let mut ordinal = U64::from(0);
    let mut hash = Sha256::new();
    loop {
        let page = files
            .read_receipts(
                FileTransferReceiptsParams {
                    receipts_ref: result.receipts_ref.clone(),
                    start_ordinal: ordinal,
                    max_receipts: 256.into(),
                    max_bytes: 50000.into(),
                },
                &reader,
            )
            .unwrap();
        assert_eq!(page.count, U64::from(20));
        assert!(page.sealed);
        assert!(serde_json::to_vec(&page).unwrap().len() <= 50000);
        assert!(page.receipts.len() <= 2);
        for entry in &page.receipts {
            use base64::Engine as _;
            hash.update(
                base64::engine::general_purpose::STANDARD
                    .decode(entry.receipt.bytes_base64.as_str())
                    .unwrap(),
            );
        }
        ordinal = page.next_ordinal;
        if !page.has_more {
            break;
        }
    }
    assert_eq!(
        hash.finalize().as_slice(),
        Sha256::digest(&bytes).as_slice()
    );
    let denied = h.auth.authenticate(&id("no-content"), None).unwrap().actor;
    assert_eq!(
        files
            .read_receipts(
                FileTransferReceiptsParams {
                    receipts_ref: result.receipts_ref,
                    start_ordinal: 0.into(),
                    max_receipts: 1.into(),
                    max_bytes: 50000.into(),
                },
                &denied
            )
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn transfer_rejects_caller_supplied_lease() {
    let h = Harness::new().await;
    let target = h.open("transfer-internal-lease").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    call.lease_id = Some(id("external-lease"));
    assert_eq!(
        h.host.invoke(&h.actor, call).await.unwrap_err().code,
        "INVALID_ARGUMENT"
    );
    h.host.shutdown().await.unwrap();
    assert_eq!(h.write_count(), 0);
}

#[tokio::test]
async fn journal_commit_failure_preserves_actual_chunk_prefix() {
    let h = Harness::new().await;
    let target = h.open("transfer-journal-failure").await;
    let reference = source(&h, &[1, 2, 3, 4, 5]);
    let gate = Arc::new(Gate::default());
    h.probe.steps.lock().unwrap().push_back(WriteStep {
        accepted: 2,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 1,
    });
    let mut call = h.call(&target, "transfer.file", params(&reference));
    call.execution_mode = Some(ExecutionMode::Independent);
    let operation = h.invoke(call).await;
    gate.entered().await;
    // 使pending -> actual的持久CAS失败，而不改变native实际接受的两字节。
    let key = id(&format!(
        "transfer-receipts-{}-0",
        operation.operation_id.as_str()
    ));
    let record = h.store.read_document(&key).unwrap().unwrap();
    h.store
        .compare_and_swap_document(&key, record.revision, record.value)
        .unwrap();
    gate.release();
    let done = h.wait(&operation.operation_id).await;
    let ActionResult::FileTransfer(result) = done.result.as_ref().unwrap() else {
        panic!("transfer evidence")
    };
    assert_eq!(done.state, OperationState::Unknown);
    assert_eq!(result.accepted, U64::from(2));
    assert_eq!(result.unknown, U64::from(0));
    assert_eq!(result.receipts_ref.revision, None);
    assert_eq!(h.write_count(), 1);
    let journal = receipts(&h, &result.receipts_ref);
    assert_eq!(journal.count, U64::from(1));
    assert!(!journal.sealed);
    assert_eq!(journal.receipts.len(), 1);
    assert_eq!(journal.receipts[0].receipt.outcome, TxOutcome::Unknown);
    assert!(journal.receipts[0].receipt.accepted_ranges.is_empty());
    assert_eq!(
        journal.receipts[0].receipt.unknown_ranges,
        vec![ByteRange {
            start: 0.into(),
            end: 2.into(),
        }]
    );
    let report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
    assert!(report.completed, "{report:?}");
    assert!(report.unsettled_operation_ids.is_empty());
    assert!(report.quarantined_sessions.is_empty());
    assert!(report.failures.is_empty());
    assert!(report.evidence_refs.contains(&ObjectRef {
        host_id: done.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: done.operation_id.clone(),
        revision: Some(done.revision),
    }));
    assert!(report.evidence_refs.contains(&result.receipts_ref));
    assert_eq!(h.store.get(&h.actor, &done.operation_id).unwrap(), done);
    assert_eq!(receipts(&h, &result.receipts_ref), journal);
    let session = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(session.state, SessionState::Closed);
    assert_eq!(session.tx_gate, TxGate::ControlUnknown);
    assert_eq!(
        h.probe
            .close_calls
            .load(std::sync::atomic::Ordering::SeqCst),
        1
    );
    assert_eq!(h.probe.closes.load(std::sync::atomic::Ordering::SeqCst), 1);
    assert_eq!(h.write_count(), 1);
    h.host.shutdown().await.unwrap();
}
