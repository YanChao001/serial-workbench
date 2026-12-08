use super::{
    physical_replay_controls::{archive_digests, evidence_path, load_loopback_archive},
    serial_loopback_capture::{approved_port, open_loopback, read_page},
    *,
};
use futures_util::FutureExt;
use serial_workbench_client::RawConnection;
use serial_workbench_host::capture::{
    format::fingerprint, replay::ReplayReader, verify::verify_directory,
};
use std::{fs, path::Path};
use tokio::time::{sleep, timeout};

const SEND_START: usize = 7;
const SEND_LENGTH: usize = 160;
const CANCEL_LENGTH: usize = 24;
const RATE: u64 = 160;

#[tokio::test]
#[ignore = "Requires an approved Windows COM loopback and the LOG-01 sealed test archive"]
async fn physical_serial_replay_transmit_requires_confirmation_and_preserves_receipts() {
    let port = approved_port("SWB_TEST_LOG14_LOOPBACK_PORT");
    let input = evidence_path("SWB_TEST_LOG14_INPUT");
    let output = evidence_path("SWB_TEST_LOG14_OUTPUT");
    fs::create_dir(&output).expect("Evidence directory must be new and its parent must exist");
    let (source, archive) = load_loopback_archive(&input);
    let verified = verify_directory(&archive).unwrap().report;
    assert!(verified.container_complete && verified.source_continuous);
    assert!(verified.unsettled_operations.is_empty());
    assert_eq!(
        verified.verified_prefix,
        source.verification.verified_prefix
    );

    let (recorded, bytes) = known_selection(&archive, &source.source);
    let host = Fixture::new().await;
    let result = std::panic::AssertUnwindSafe(exercise(&host, &port, &archive, &recorded, &bytes))
        .catch_unwind()
        .await;
    host.finish().await;
    let physical = result.unwrap_or_else(|failure| std::panic::resume_unwind(failure));
    let after = archive_digests(&archive);
    assert_eq!(after, source.archive_sha256);
    assert_eq!(fingerprint(&archive).unwrap(), verified.source_fingerprint);
    let receipt = json!({
        "port": port,
        "archiveFilesSha256": after,
        "originalFingerprint": source.verification.source_fingerprint,
        "replayedCopyFingerprint": verified.source_fingerprint,
        "recordedSelection": recorded,
        "physical": physical,
    });
    fs::write(
        output.join("receipt.json"),
        serde_json::to_vec_pretty(&receipt).unwrap(),
    )
    .unwrap();
    eprintln!("Physical replay receipt saved to {}", output.display());
}

fn known_selection(archive: &Path, source: &Target) -> (ReplayTransmitSpan, Vec<u8>) {
    let mut reader = ReplayReader::open(archive, ReplayMode::Fastest).unwrap();
    let head = reader.read(100, 0).unwrap();
    let mut first_intent = None;
    let mut first_receipt = None;
    for item in &head.records {
        let ReplayRecord::Inline { record, .. } = item else {
            panic!("Expected inline loopback events");
        };
        let CaptureEntry::Event(event) = &record.entry else {
            panic!("Expected continuous loopback events");
        };
        match &event.payload {
            RawPayload::TxIntent(intent) if first_intent.is_none() => {
                first_intent = Some((record, event, intent));
            }
            RawPayload::Tx(receipt)
                if first_intent
                    .is_some_and(|(_, _, intent)| intent.operation_id == receipt.operation_id) =>
            {
                first_receipt = Some(receipt);
                break;
            }
            _ => {}
        }
    }
    let (record, event, intent) = first_intent.expect("Expected physical TX intent");
    let receipt = first_receipt.expect("Expected physical TX settlement");
    assert_eq!(event.host_id, source.host_id);
    assert_eq!(Some(&event.session_id), source.session_id.as_ref());
    assert_eq!(Some(event.session_epoch), source.session_epoch);
    assert_eq!(intent.byte_start.get(), 0);
    assert_eq!(receipt.outcome, TxOutcome::Accepted);
    assert!(receipt.unknown_ranges.is_empty());
    assert_eq!(receipt.bytes_base64, intent.bytes_base64);
    assert_eq!(
        receipt.accepted_ranges,
        [ByteRange {
            start: 0.into(),
            end: intent.byte_end
        }]
    );
    let recorded_bytes = STANDARD.decode(intent.bytes_base64.as_str()).unwrap();
    let end = SEND_START + SEND_LENGTH;
    let selected = &recorded_bytes[SEND_START..end];
    // LOG-01 generates test bytes from successive little-endian block numbers.
    let approved_sample: Vec<u8> = (0..(end as u64).div_ceil(32))
        .flat_map(|block| sha2::Sha256::digest(block.to_le_bytes()))
        .collect();
    assert_eq!(selected, &approved_sample[SEND_START..end]);

    (
        ReplayTransmitSpan {
            record_ordinal: record.record_ordinal,
            source: SourceRange {
                host_id: event.host_id.clone(),
                session_id: event.session_id.clone(),
                session_epoch: event.session_epoch,
                event_start: event.event_seq,
                event_end: event.event_seq.checked_next().unwrap(),
                byte_start: Some((SEND_START as u64).into()),
                byte_end: Some((end as u64).into()),
                direction: Some(Direction::Tx),
            },
            output_offset: 0.into(),
        },
        selected.to_vec(),
    )
}

async fn exercise(
    host: &Fixture,
    port: &str,
    archive: &Path,
    recorded: &ReplayTransmitSpan,
    bytes: &[u8],
) -> Value {
    let (session, configuration, _) = open_loopback(host, port).await;
    let raw = host.user.connect_raw().await.unwrap();
    let before = cursor(host, &raw, &session).await;
    let imported = host
        .action(
            &host.control,
            "file.register",
            host.host(),
            json!({"path": archive.to_str().unwrap(), "purpose": "capture_source"}),
        )
        .await;
    let Some(ActionResult::FileMetadata(file)) = imported.result else {
        panic!("Archive was not registered: {:?}", imported.error);
    };
    assert!(file.file_ref.revision.is_some());
    let selection = ReplayTransmitSelection {
        capture_ref: file.file_ref,
        direction: Direction::Tx,
        bytes_per_second: RATE.into(),
        source_range: Some(recorded.source.clone()),
    };
    let review = preview(host, &host.user, &session, &selection).await;
    assert_eq!(review.capture_ref, selection.capture_ref);
    assert_eq!(review.target, session);
    assert_eq!(review.configuration, configuration);
    assert_eq!(review.direction, Direction::Tx);
    assert_eq!(review.bytes_per_second, RATE.into());
    assert_eq!(review.bytes_base64.as_str(), STANDARD.encode(bytes));
    assert_eq!(review.spans.as_slice(), std::slice::from_ref(recorded));
    assert_eq!(cursor(host, &raw, &session).await, before);

    let mut changed = selection.clone();
    changed.bytes_per_second = (RATE + 1).into();
    let stale = start(
        &host.user,
        confirmed_call(host, &host.user, &session, &changed, &review),
    )
    .await;
    let stale = host.wait(&stale, false).await;
    assert_eq!(stale.state, OperationState::Interrupted, "{stale:?}");
    assert!(stale.result.is_none());
    assert_eq!(stale.error.unwrap().code, "REPLAY_PREVIEW_CHANGED");

    let mut wrong_epoch = confirmed_call(host, &host.user, &session, &selection, &review);
    wrong_epoch.target.session_epoch = Some(session.session_epoch.unwrap().checked_next().unwrap());
    assert_eq!(
        failure(
            host.user
                .request(RpcRequest::Invoke(wrong_epoch))
                .await
                .unwrap()
        )
        .code,
        "EPOCH_MISMATCH"
    );
    host.grant(
        "content.read",
        host.reference_target(&selection.capture_ref),
    );
    host.grant("metadata.read", session.clone());
    let observer = preview(host, &host.observer, &session, &selection).await;
    assert_eq!(observer.bytes_base64, review.bytes_base64);
    let forbidden = confirmed_call(host, &host.observer, &session, &selection, &observer);
    assert_eq!(
        failure(
            host.observer
                .request(RpcRequest::Invoke(forbidden))
                .await
                .unwrap()
        )
        .code,
        "PERMISSION_DENIED"
    );
    assert_eq!(cursor(host, &raw, &session).await, before);

    let approved = confirmed_call(host, &host.user, &session, &selection, &review);
    let started = start(&host.user, approved.clone()).await;
    let terminal = host.wait(&started, false).await;
    assert_eq!(terminal.state, OperationState::Succeeded, "{terminal:?}");
    assert_eq!(
        start(&host.user, approved).await.operation_id,
        terminal.operation_id
    );
    let journal = public_receipts(host, &raw, &terminal, recorded, SEND_LENGTH, SEND_LENGTH).await;
    let paced = observe_exchange(
        host,
        &raw,
        &session,
        before.get() + 1,
        &journal.receipts,
        bytes,
    )
    .await;
    assert!(paced.len() > 1);
    let paced_ns = paced.last().unwrap() - paced[0];
    // An initial chunk can use the available pacing credit. A 160-byte run still spans most of a second.
    assert!(
        paced_ns >= 850_000_000,
        "Paced replay sent the selected range in {paced_ns} ns"
    );

    let before_cancel = cursor(host, &raw, &session).await;
    let mut slow = selection;
    slow.bytes_per_second = 1.into();
    slow.source_range.as_mut().unwrap().byte_end =
        Some(((SEND_START + CANCEL_LENGTH) as u64).into());
    let slow_review = preview(host, &host.user, &session, &slow).await;
    assert_eq!(slow_review.target, session);
    assert_eq!(slow_review.configuration, configuration);
    assert_eq!(slow_review.bytes_per_second.get(), 1);
    assert_eq!(
        slow_review.bytes_base64.as_str(),
        STANDARD.encode(&bytes[..CANCEL_LENGTH])
    );
    assert_eq!(cursor(host, &raw, &session).await, before_cancel);
    let slow_started = start(
        &host.user,
        confirmed_call(host, &host.user, &session, &slow, &slow_review),
    )
    .await;
    timeout(Duration::from_secs(8), async {
        loop {
            let current = host.store.get(&host.operator, &slow_started.operation_id).unwrap();
            assert!(!current.state.is_terminal(), "Paced replay settled before cancellation");
            if matches!(current.result, Some(ActionResult::FileTransfer(result)) if result.accepted.get() > 0) {
                break;
            }
            sleep(Duration::from_millis(5)).await;
        }
    }).await.unwrap();
    let cancel = host.call(
        &host.user,
        "operation.cancel",
        host.target("operation", slow_started.operation_id.as_str()),
        json!({"reason":"user"}),
    );
    success(
        host.user
            .request(RpcRequest::OperationCancel(cancel))
            .await
            .unwrap(),
    );
    let cancelled = host.wait(&slow_started, false).await;
    assert_eq!(cancelled.state, OperationState::Cancelled, "{cancelled:?}");
    let Some(ActionResult::FileTransfer(prefix)) = &cancelled.result else {
        panic!("Cancelled operation must retain its accepted prefix");
    };
    let accepted = prefix.accepted.get() as usize;
    assert!((1..CANCEL_LENGTH).contains(&accepted));
    let cancelled_journal =
        public_receipts(host, &raw, &cancelled, recorded, CANCEL_LENGTH, accepted).await;
    observe_exchange(
        host,
        &raw,
        &session,
        before_cancel.get() + 1,
        &cancelled_journal.receipts,
        &bytes[..accepted],
    )
    .await;
    let after_cancel = cursor(host, &raw, &session).await;
    sleep(Duration::from_millis(1100)).await;
    assert_eq!(cursor(host, &raw, &session).await, after_cancel);
    assert_eq!(
        public_receipts(host, &raw, &cancelled, recorded, CANCEL_LENGTH, accepted).await,
        cancelled_journal
    );
    let closed = host
        .action(&host.user, "session.close", session.clone(), json!({}))
        .await;
    assert_eq!(
        closed.state,
        OperationState::Succeeded,
        "{:?}",
        closed.error
    );
    json!({
        "configuration": configuration,
        "target": session,
        "initialCursor": before,
        "cursorAfterCancellation": after_cancel,
        "negativeChecks": ["preview", "REPLAY_PREVIEW_CHANGED", "EPOCH_MISMATCH", "PERMISSION_DENIED"],
        "confirmed": {
            "operationId": terminal.operation_id,
            "preview": review,
            "measuredIntentSpanNs": paced_ns,
            "journal": journal,
        },
        "cancelled": {
            "operationId": cancelled.operation_id,
            "requested": CANCEL_LENGTH,
            "acceptedPrefix": accepted,
            "rate": slow_review.bytes_per_second,
            "journal": cancelled_journal,
        },
    })
}

async fn preview(
    host: &Fixture,
    client: &HostClient,
    session: &Target,
    selection: &ReplayTransmitSelection,
) -> ReplayTransmitPreview {
    let query = host.query(
        client,
        "replay.transmit.preview",
        session.clone(),
        json!(selection),
    );
    let RpcResult::Query(QueryResult::ReplayTransmitPreview(preview)) =
        success(client.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected read-only replay preview");
    };
    *preview
}

fn confirmed_call(
    host: &Fixture,
    client: &HostClient,
    session: &Target,
    selection: &ReplayTransmitSelection,
    preview: &ReplayTransmitPreview,
) -> Call {
    let mut call = host.call(
        client,
        "replay.transmit",
        session.clone(),
        json!({"selection": selection, "previewDigest": preview.preview_digest}),
    );
    call.expected_revision = Some(preview.target_revision);
    call.execution_mode = Some(ExecutionMode::Independent);
    call
}

async fn start(client: &HostClient, call: Call) -> Operation {
    let RpcResult::Operation(started) =
        success(client.request(RpcRequest::Invoke(call)).await.unwrap())
    else {
        panic!("Expected replay transmission operation");
    };
    started.operation
}

async fn public_receipts(
    host: &Fixture,
    raw: &RawConnection,
    terminal: &Operation,
    recorded: &ReplayTransmitSpan,
    requested: usize,
    accepted: usize,
) -> FileTransferReceiptsResult {
    let Some(ActionResult::FileTransfer(transfer)) = &terminal.result else {
        panic!("Expected transfer receipt: {terminal:?}");
    };
    assert_eq!(transfer.requested.get(), requested as u64);
    assert_eq!(transfer.accepted.get(), accepted as u64);
    assert_eq!(transfer.unknown.get(), 0);
    assert!(!transfer.peer_acknowledged);
    let operation = host.query(
        &host.user,
        "operation.get",
        host.target("operation", terminal.operation_id.as_str()),
        json!({"operationId":terminal.operation_id}),
    );
    let RpcResult::Operation(public) = success(
        host.user
            .request(RpcRequest::OperationGet(operation))
            .await
            .unwrap(),
    ) else {
        panic!("Expected public operation receipt");
    };
    assert_eq!(public.operation.result, terminal.result);
    assert_eq!(public.operation.state, terminal.state);
    let query = host.query(
        &host.user, "transfer.receiptsRead", host.reference_target(&transfer.receipts_ref),
        json!({"receiptsRef":transfer.receipts_ref, "startOrdinal":"0", "maxReceipts":"32", "maxBytes":"65536"}),
    );
    let RpcResult::Query(QueryResult::FileTransferReceipts(journal)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected public chunk receipts");
    };
    assert!(journal.sealed && !journal.has_more);
    assert_eq!(journal.receipts_ref, transfer.receipts_ref);
    assert_eq!(journal.count.get(), journal.receipts.len() as u64);
    let mut offset = 0;
    for item in &journal.receipts {
        assert_eq!(item.receipt.operation_id, terminal.operation_id);
        assert_eq!(item.receipt.outcome, TxOutcome::Accepted);
        assert!(item.receipt.unknown_ranges.is_empty());
        let length = item.receipt.byte_end.get() - item.receipt.byte_start.get();
        assert_eq!(
            item.receipt.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: length.into()
            }]
        );
        assert_eq!(item.source_offset.get(), offset);
        let [span] = item.replay_spans.as_deref().unwrap() else {
            panic!("Expected a single clipped source span per chunk");
        };
        let recorded_start = recorded.source.byte_start.unwrap().get();
        assert_eq!(
            span,
            &ReplayTransmitSpan {
                record_ordinal: recorded.record_ordinal,
                output_offset: offset.into(),
                source: SourceRange {
                    byte_start: Some((recorded_start + offset).into()),
                    byte_end: Some((recorded_start + offset + length).into()),
                    ..recorded.source.clone()
                },
            },
        );
        offset += length;
    }
    assert_eq!(offset, accepted as u64);
    journal
}

async fn cursor(host: &Fixture, raw: &RawConnection, session: &Target) -> U64 {
    let query = host.query(&host.user, "stream.cursor", session.clone(), json!({}));
    let RpcResult::Query(QueryResult::StreamCursor(cursor)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected current physical Raw cursor");
    };
    cursor.cursor.position
}

async fn observe_exchange(
    host: &Fixture,
    raw: &RawConnection,
    session: &Target,
    mut sequence: u64,
    journal: &[FileTransferReceipt],
    expected: &[u8],
) -> Vec<u64> {
    let mut rx = Vec::new();
    let mut tx = Vec::new();
    let mut settled = 0;
    let mut intent_times = Vec::new();
    timeout(Duration::from_secs(5), async {
        loop {
            for event in read_page(host, raw, session, &mut sequence).await.events {
                assert_eq!(event.host_id, session.host_id);
                assert_eq!(Some(event.session_id), session.session_id);
                assert_eq!(Some(event.session_epoch), session.session_epoch);
                match event.payload {
                    RawPayload::Rx(payload) => {
                        STANDARD
                            .decode_vec(payload.bytes_base64.as_str(), &mut rx)
                            .unwrap();
                        assert!(
                            expected.starts_with(&rx),
                            "Physical RX differs from the approved selection"
                        );
                    }
                    RawPayload::TxIntent(intent) => {
                        let chunk = &journal[intent_times.len()].receipt;
                        assert_eq!(intent.operation_id, chunk.operation_id);
                        assert_eq!(intent.bytes_base64, chunk.bytes_base64);
                        assert_eq!(intent.byte_start, chunk.byte_start);
                        assert_eq!(intent.byte_end, chunk.byte_end);
                        intent_times.push(event.time.source_mono_ns.get());
                        STANDARD
                            .decode_vec(intent.bytes_base64.as_str(), &mut tx)
                            .unwrap();
                        assert!(
                            expected.starts_with(&tx),
                            "Physical TX differs from the approved selection"
                        );
                    }
                    RawPayload::Tx(receipt) => {
                        assert_eq!(receipt.as_ref(), &journal[settled].receipt);
                        settled += 1;
                    }
                    RawPayload::Gap(gap) => panic!("Unexpected physical source gap: {gap:?}"),
                    _ => {}
                }
            }
            if rx == expected && tx == expected && settled == journal.len() {
                break;
            }
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("Physical serial replay did not completely settle");
    assert_eq!(intent_times.len(), journal.len());
    intent_times
}
